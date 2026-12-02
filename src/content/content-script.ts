import { AdapterRegistry } from '@/adapters/adapter-registry';
import { serializeError } from '@/shared/errors';
import type { ExtensionMessage, MessageResponse, PageContextSnapshot } from '@/shared/types';
import { isValidExtensionMessage, validateInsertCodePayload } from '@/shared/validators';
import { loadSettings } from '@/storage/settings';
import { DomChangeObserver } from './dom-observer';
import { EditorDetector } from './editor-detector';
import { LanguageDetector } from './language-detector';
import { ProblemDetector } from './problem-detector';

declare global {
  interface Window {
    __CODEPILOT_CONTENT_INSTALLED__?: boolean;
  }
}

export function createContentController(targetDoc: Document = document, overrideUrl?: string) {
  const registry = new AdapterRegistry();
  const problemDetector = new ProblemDetector(registry);
  const languageDetector = new LanguageDetector();
  const editorDetector = new EditorDetector();

  let lastSignature = '';

  const getUrl = () => overrideUrl ?? targetDoc.location?.href ?? window.location.href;

  async function getAdapterFlags() {
    try {
      const settings = await loadSettings();
      return settings.enabledAdapters;
    } catch {
      return { guvi: true, generic: true };
    }
  }

  async function buildSnapshot(): Promise<
    Omit<PageContextSnapshot, 'tabId'> & { signature: string }
  > {
    const url = getUrl();
    const flags = await getAdapterFlags();
    const detected = problemDetector.detect(targetDoc, url, flags);
    const adapter = detected.adapter;

    return {
      url,
      title: targetDoc.title,
      platform: adapter?.id ?? 'unsupported',
      adapterName: adapter?.name ?? 'Unsupported Page',
      contentScriptReady: true,
      problem: detected.problem,
      detectedLanguage: languageDetector.detect(adapter, targetDoc),
      editor: editorDetector.detect(adapter, targetDoc),
      executionOutput: adapter ? adapter.getExecutionOutput(targetDoc) : null,
      lastUpdatedAt: Date.now(),
      signature: detected.signature,
    };
  }

  function omitSignature(
    snapshot: Omit<PageContextSnapshot, 'tabId'> & { signature: string }
  ): Omit<PageContextSnapshot, 'tabId'> {
    return {
      url: snapshot.url,
      title: snapshot.title,
      platform: snapshot.platform,
      adapterName: snapshot.adapterName,
      contentScriptReady: snapshot.contentScriptReady,
      problem: snapshot.problem,
      detectedLanguage: snapshot.detectedLanguage,
      editor: snapshot.editor,
      executionOutput: snapshot.executionOutput,
      lastUpdatedAt: snapshot.lastUpdatedAt,
      error: snapshot.error,
    };
  }

  const observer = new DomChangeObserver(async () => {
    try {
      const snapshot = await buildSnapshot();
      if (snapshot.signature && snapshot.signature !== lastSignature) {
        lastSignature = snapshot.signature;
        void chrome.runtime.sendMessage({
          type: 'PROBLEM_DETECTED',
          payload: omitSignature(snapshot),
        }).catch(() => {
          // Background may be waking up or side panel closed; safe to ignore
        });
      }
    } catch {
      // Never throw inside observer callback
    }
  }, 450);

  async function handleMessage(message: unknown): Promise<MessageResponse> {
    if (!isValidExtensionMessage(message)) {
      return {
        ok: false,
        error: {
          category: 'VALIDATION',
          code: 'INVALID_MESSAGE',
          message: 'Received an unknown or malformed message in content script.',
          recoverable: true,
        },
      };
    }

    try {
      const msg = message as ExtensionMessage;
      const flags = await getAdapterFlags();
      const adapter = registry.resolveAdapter(getUrl(), flags);

      switch (msg.type) {
        case 'PING':
          return {
            ok: true,
            data: { ready: true, url: getUrl(), platform: adapter?.id ?? 'unsupported' },
          };

        case 'READ_PROBLEM': {
          const snapshot = await buildSnapshot();
          lastSignature = snapshot.signature;
          return { ok: true, data: omitSignature(snapshot) };
        }

        case 'DETECT_LANGUAGE':
          return {
            ok: true,
            data: { language: languageDetector.detect(adapter, targetDoc) },
          };

        case 'DETECT_EDITOR':
          return {
            ok: true,
            data: editorDetector.detect(adapter, targetDoc),
          };

        case 'GET_EDITOR_CONTENT':
          return {
            ok: true,
            data: {
              code: editorDetector.getCode(adapter, targetDoc),
              editor: editorDetector.detect(adapter, targetDoc),
            },
          };

        case 'INSERT_CODE': {
          const payload = validateInsertCodePayload(msg.payload);
          const result = editorDetector.insertCode(adapter, targetDoc, payload.code);
          return { ok: result.inserted, data: result };
        }

        case 'GET_EXECUTION_OUTPUT':
          return {
            ok: true,
            data: adapter ? adapter.getExecutionOutput(targetDoc) : null,
          };

        default:
          return {
            ok: false,
            error: {
              category: 'BROWSER',
              code: 'UNHANDLED_MESSAGE',
              message: `Content script does not handle message type ${msg.type}.`,
              recoverable: true,
            },
          };
      }
    } catch (err) {
      return {
        ok: false,
        error: serializeError(err, 'BROWSER'),
      };
    }
  }

  function start(): void {
    const adapter = registry.resolveAdapter(getUrl());
    const targets = adapter ? adapter.getObservationTargets(targetDoc) : [targetDoc.body];
    observer.start(targetDoc, targets);

    targetDoc.addEventListener('change', (ev) => {
      if (ev.target instanceof HTMLSelectElement) {
        const lang = languageDetector.detect(registry.resolveAdapter(getUrl()), targetDoc);
        if (lang) {
          void buildSnapshot().then((snapshot) => {
            void chrome.runtime.sendMessage({
              type: 'PROBLEM_DETECTED',
              payload: omitSignature(snapshot),
            }).catch(() => undefined);
          });
        }
      }
    });
  }

  return {
    start,
    stop: () => observer.stop(),
    handleMessage,
    buildSnapshot,
  };
}

if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  if (!window.__CODEPILOT_CONTENT_INSTALLED__) {
    window.__CODEPILOT_CONTENT_INSTALLED__ = true;
    const controller = createContentController();
    controller.start();

    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      void controller.handleMessage(message).then(sendResponse);
      return true;
    });
  }
}
