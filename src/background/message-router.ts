import { AIClient } from '@/ai/ai-client';
import { buildChatMessages } from '@/ai/prompts/coding-prompts';
import { debugCode } from '@/coding/code-debugger';
import { explainCode } from '@/coding/code-explainer';
import { generateSolution } from '@/coding/solution-generator';
import { STORAGE_KEYS } from '@/shared/constants';
import { CodePilotError, serializeError } from '@/shared/errors';
import type {
  AIRequestPayload,
  ConnectionStatusInfo,
  EditorDetectionResult,
  ExtensionMessage,
  InsertCodeResult,
  MessageResponse,
  PageContextSnapshot,
} from '@/shared/types';
import { isValidExtensionMessage, validateInsertCodePayload } from '@/shared/validators';
import { loadPageContext, savePageContext } from '@/storage/session-manager';
import { loadSettings } from '@/storage/settings';
import { isRestrictedBrowserUrl } from './permissions';

export class BackgroundMessageRouter {
  private readonly aiClient = new AIClient();

  private async resolveTargetTab(explicitTabId?: number): Promise<chrome.tabs.Tab> {
    if (typeof explicitTabId === 'number') {
      try {
        return await chrome.tabs.get(explicitTabId);
      } catch (err) {
        throw new CodePilotError('BROWSER', 'TAB_UNAVAILABLE', 'Target tab was closed or is unavailable.', {
          cause: err,
        });
      }
    }

    const activeTabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const primary = activeTabs[0];
    if (primary && typeof primary.id === 'number' && !primary.url?.startsWith('chrome-extension://')) {
      return primary;
    }

    // If the extension UI itself is focused as a tab (e.g., Playwright or pinned tab), pick the active/recent webpage tab
    const windowTabs = await chrome.tabs.query({ lastFocusedWindow: true });
    const webpageTab =
      windowTabs.find((t) => typeof t.id === 'number' && t.url && /^https?:\/\//i.test(t.url)) ??
      (await chrome.tabs.query({ active: true })).find(
        (t) => typeof t.id === 'number' && t.url && !t.url.startsWith('chrome-extension://')
      );

    if (webpageTab && typeof webpageTab.id === 'number') {
      return webpageTab;
    }

    if (!primary || typeof primary.id !== 'number') {
      throw new CodePilotError('BROWSER', 'TAB_UNAVAILABLE', 'No active browser tab found.');
    }
    return primary;
  }

  private async ensureContentScript(tabId: number): Promise<void> {
    try {
      await chrome.tabs.sendMessage(tabId, { type: 'PING' });
      return;
    } catch {
      // Content script missing; inject dynamically if permitted
    }

    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content/content-script.js'],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/cannot access|permission|missing host/i.test(msg)) {
        throw new CodePilotError(
          'BROWSER',
          'PERMISSION_DENIED',
          'Site permission is required to inspect this page. Grant site access or open a supported website like GUVI CodeKata.',
          { details: msg, cause: err }
        );
      }
      throw new CodePilotError(
        'BROWSER',
        'CONTENT_SCRIPT_UNAVAILABLE',
        'Could not attach content script to the active tab. Reload the tab and try again.',
        { details: msg, cause: err }
      );
    }
  }

  private async sendToTabContent<T>(tab: chrome.tabs.Tab, message: ExtensionMessage): Promise<T> {
    if (typeof tab.id !== 'number') {
      throw new CodePilotError('BROWSER', 'TAB_UNAVAILABLE', 'Active tab has no valid tab ID.');
    }
    if (isRestrictedBrowserUrl(tab.url)) {
      throw new CodePilotError(
        'BROWSER',
        'UNSUPPORTED_WEBSITE',
        'Browser internal pages (chrome://, extensions, Web Store) cannot be inspected.'
      );
    }

    await this.ensureContentScript(tab.id);
    const response = (await chrome.tabs.sendMessage(tab.id, message)) as MessageResponse<T> | undefined;
    if (!response) {
      throw new CodePilotError(
        'BROWSER',
        'CONTENT_SCRIPT_UNAVAILABLE',
        'No response received from the active webpage.'
      );
    }
    if (!response.ok) {
      const err = response.error;
      throw new CodePilotError(
        err?.category ?? 'BROWSER',
        err?.code ?? 'CONTENT_ERROR',
        err?.message ?? 'Content script operation failed.',
        { details: err?.details }
      );
    }
    return response.data as T;
  }

  private async readEditorCodeFromMainWorld(tabId: number): Promise<string | null> {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: () => {
          const w = window as unknown as {
            ace?: { edit?: (el: Element) => { getValue?: () => string } };
            monaco?: { editor?: { getEditors?: () => Array<{ getValue?: () => string }> } };
          };
          const aceEl = document.querySelector('#editor.ace_editor, #ide-ace-editor.ace_editor, .ace_editor');
          if (aceEl && w.ace?.edit) {
            try {
              const val = w.ace.edit(aceEl).getValue?.();
              if (typeof val === 'string') return val;
            } catch {
              // Ignore
            }
          }
          const monacoEditors = w.monaco?.editor?.getEditors?.();
          if (Array.isArray(monacoEditors) && monacoEditors[0]?.getValue) {
            try {
              return monacoEditors[0].getValue();
            } catch {
              // Ignore
            }
          }
          const cm5El = document.querySelector('.CodeMirror') as { CodeMirror?: { getValue?: () => string } } | null;
          if (cm5El?.CodeMirror?.getValue) {
            return cm5El.CodeMirror.getValue();
          }
          const cm6El = document.querySelector('.cm-editor') as {
            cmView?: { view?: { state?: { doc?: { toString: () => string } } } };
          } | null;
          if (cm6El?.cmView?.view?.state?.doc) {
            return cm6El.cmView.view.state.doc.toString();
          }
          return null;
        },
      });
      const val = results[0]?.result;
      return typeof val === 'string' ? val : null;
    } catch {
      return null;
    }
  }

  private async insertCodeInMainWorld(tabId: number, code: string): Promise<InsertCodeResult | null> {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        args: [code],
        func: (newCode: string): InsertCodeResult | null => {
          const w = window as unknown as {
            ace?: { edit?: (el: Element) => { setValue?: (v: string, cursorPos?: number) => void; clearSelection?: () => void } };
            monaco?: { editor?: { getEditors?: () => Array<{ getModel?: () => { setValue?: (v: string) => void } | null; setValue?: (v: string) => void }> } };
          };

          const aceEl = document.querySelector('#editor.ace_editor, #ide-ace-editor.ace_editor, .ace_editor');
          if (aceEl && w.ace?.edit) {
            try {
              const ed = w.ace.edit(aceEl);
              if (ed.setValue) {
                ed.setValue(newCode, -1);
                ed.clearSelection?.();
                return { inserted: true, editorKind: 'ace', message: 'Code inserted via Ace editor API.' };
              }
            } catch {
              // Fallback below
            }
          }

          const monacoEditors = w.monaco?.editor?.getEditors?.();
          if (Array.isArray(monacoEditors) && monacoEditors[0]) {
            try {
              const model = monacoEditors[0].getModel?.();
              if (model?.setValue) {
                model.setValue(newCode);
                return { inserted: true, editorKind: 'monaco', message: 'Code inserted via Monaco editor model.' };
              }
              if (monacoEditors[0].setValue) {
                monacoEditors[0].setValue(newCode);
                return { inserted: true, editorKind: 'monaco', message: 'Code inserted via Monaco editor.' };
              }
            } catch {
              // Fallback below
            }
          }

          const cm5El = document.querySelector('.CodeMirror') as { CodeMirror?: { setValue?: (v: string) => void } } | null;
          if (cm5El?.CodeMirror?.setValue) {
            cm5El.CodeMirror.setValue(newCode);
            return { inserted: true, editorKind: 'codemirror5', message: 'Code inserted via CodeMirror 5 API.' };
          }

          const cm6El = document.querySelector('.cm-editor') as {
            cmView?: {
              view?: {
                state?: { doc?: { length: number } };
                dispatch?: (tr: { changes: { from: number; to: number; insert: string } }) => void;
              };
            };
          } | null;
          if (cm6El?.cmView?.view?.dispatch && cm6El.cmView.view.state?.doc) {
            cm6El.cmView.view.dispatch({
              changes: {
                from: 0,
                to: cm6El.cmView.view.state.doc.length,
                insert: newCode,
              },
            });
            return { inserted: true, editorKind: 'codemirror6', message: 'Code inserted via CodeMirror 6 view.' };
          }

          return null;
        },
      });
      return (results[0]?.result as InsertCodeResult | null) ?? null;
    } catch {
      return null;
    }
  }

  private async persistConnectionStatus(status: ConnectionStatusInfo): Promise<void> {
    const store = chrome.storage.session ?? chrome.storage.local;
    try {
      await store.set({ [STORAGE_KEYS.CONNECTION_STATUS]: status });
    } catch {
      // Non-fatal
    }
  }

  public async executeAIRequest(
    payload: AIRequestPayload,
    onDelta?: (delta: string, accumulated: string) => void
  ): Promise<Record<string, unknown>> {
    const settings = await loadSettings();
    const useStream = payload.stream ?? settings.general.streamResponses;

    switch (payload.task) {
      case 'solve': {
        if (!payload.problem) {
          throw new CodePilotError(
            'PROBLEM',
            'PROBLEM_INCOMPLETE',
            'Read or enter a coding problem before generating a solution.'
          );
        }
        const res = await generateSolution({
          requestId: payload.requestId,
          aiClient: this.aiClient,
          aiSettings: settings.ai,
          problem: payload.problem,
          language: payload.language,
          extraInstructions: payload.prompt,
          stream: useStream,
          onDelta,
        });
        return {
          task: 'solve',
          fullText: res.rawText,
          solution: res.solution,
          model: res.model,
          usage: res.usage,
        };
      }

      case 'explain': {
        const res = await explainCode({
          requestId: payload.requestId,
          aiClient: this.aiClient,
          aiSettings: settings.ai,
          code: payload.code ?? '',
          language: payload.language,
          problem: payload.problem,
          includeEdgeCases: settings.general.includeEdgeCasesInExplanation,
          stream: useStream,
          onDelta,
        });
        return {
          task: 'explain',
          fullText: res.rawText,
          explanation: res.explanation,
          model: res.model,
          usage: res.usage,
        };
      }

      case 'debug': {
        const res = await debugCode({
          requestId: payload.requestId,
          aiClient: this.aiClient,
          aiSettings: settings.ai,
          code: payload.code ?? '',
          language: payload.language,
          problem: payload.problem,
          compilerOutput: payload.compilerOutput,
          runtimeErrors: payload.runtimeErrors,
          expectedOutput: payload.expectedOutput,
          actualOutput: payload.actualOutput,
          stream: useStream,
          onDelta,
        });
        return {
          task: 'debug',
          fullText: res.rawText,
          debug: res.debug,
          model: res.model,
          usage: res.usage,
        };
      }

      case 'chat': {
        const messages = buildChatMessages({
          userPrompt: payload.prompt ?? '',
          language: payload.language,
          problem: payload.problem,
          workspaceCode: payload.code,
          history: payload.history,
        });
        const res = await this.aiClient.complete({
          requestId: payload.requestId,
          aiSettings: settings.ai,
          messages,
          stream: useStream,
          onDelta,
        });
        return {
          task: 'chat',
          fullText: res.content,
          model: res.model,
          usage: res.usage,
        };
      }
    }
  }

  public async handleMessage(
    message: unknown,
    sender?: chrome.runtime.MessageSender
  ): Promise<MessageResponse> {
    if (!isValidExtensionMessage(message)) {
      return {
        ok: false,
        error: {
          category: 'VALIDATION',
          code: 'INVALID_MESSAGE',
          message: 'Unknown or malformed extension message.',
          recoverable: true,
        },
      };
    }

    try {
      const msg = message as ExtensionMessage;

      switch (msg.type) {
        case 'PING':
          return { ok: true, data: { alive: true, timestamp: Date.now() } };

        case 'PROBLEM_DETECTED': {
          const tabId = sender?.tab?.id;
          if (typeof tabId === 'number' && msg.payload && typeof msg.payload === 'object') {
            const snapshot: PageContextSnapshot = {
              ...(msg.payload as Omit<PageContextSnapshot, 'tabId'>),
              tabId,
            };
            await savePageContext(tabId, snapshot);
          }
          return { ok: true };
        }

        case 'GET_PAGE_CONTEXT': {
          const tab = await this.resolveTargetTab(msg.tabId);
          if (typeof tab.id !== 'number') {
            throw new CodePilotError('BROWSER', 'TAB_UNAVAILABLE', 'No active tab ID.');
          }
          const cached = await loadPageContext(tab.id);
          if (cached && cached.url === (tab.url ?? cached.url)) {
            return { ok: true, data: cached };
          }
          if (isRestrictedBrowserUrl(tab.url)) {
            const unsupportedSnapshot: PageContextSnapshot = {
              tabId: tab.id,
              url: tab.url ?? '',
              title: tab.title ?? 'Browser Page',
              platform: 'unsupported',
              adapterName: 'Unsupported Page',
              contentScriptReady: false,
              problem: null,
              detectedLanguage: null,
              editor: null,
              executionOutput: null,
              lastUpdatedAt: Date.now(),
              error: 'Browser internal pages cannot be inspected.',
            };
            return { ok: true, data: unsupportedSnapshot };
          }
          try {
            const snapshot = await this.sendToTabContent<Omit<PageContextSnapshot, 'tabId'>>(tab, {
              type: 'READ_PROBLEM',
            });
            const fullSnapshot: PageContextSnapshot = { ...snapshot, tabId: tab.id };
            await savePageContext(tab.id, fullSnapshot);
            return { ok: true, data: fullSnapshot };
          } catch (err) {
            const serialized = serializeError(err, 'BROWSER');
            const fallback: PageContextSnapshot = {
              tabId: tab.id,
              url: tab.url ?? '',
              title: tab.title ?? '',
              platform: 'unsupported',
              adapterName: 'Disconnected',
              contentScriptReady: false,
              problem: null,
              detectedLanguage: null,
              editor: null,
              executionOutput: null,
              lastUpdatedAt: Date.now(),
              error: serialized.message,
            };
            return { ok: true, data: fallback };
          }
        }

        case 'READ_PROBLEM': {
          const tab = await this.resolveTargetTab(msg.tabId);
          const snapshot = await this.sendToTabContent<Omit<PageContextSnapshot, 'tabId'>>(tab, {
            type: 'READ_PROBLEM',
          });
          const fullSnapshot: PageContextSnapshot = { ...snapshot, tabId: tab.id! };
          await savePageContext(tab.id!, fullSnapshot);
          return { ok: true, data: fullSnapshot };
        }

        case 'DETECT_LANGUAGE': {
          const tab = await this.resolveTargetTab(msg.tabId);
          const data = await this.sendToTabContent(tab, { type: 'DETECT_LANGUAGE' });
          return { ok: true, data };
        }

        case 'DETECT_EDITOR': {
          const tab = await this.resolveTargetTab(msg.tabId);
          const data = await this.sendToTabContent(tab, { type: 'DETECT_EDITOR' });
          return { ok: true, data };
        }

        case 'GET_EDITOR_CONTENT': {
          const tab = await this.resolveTargetTab(msg.tabId);
          const domData = await this.sendToTabContent<{
            code: string | null;
            editor: EditorDetectionResult | null;
          }>(tab, { type: 'GET_EDITOR_CONTENT' });
          const mainWorldCode = await this.readEditorCodeFromMainWorld(tab.id!);
          return {
            ok: true,
            data: {
              code: mainWorldCode ?? domData.code,
              editor: domData.editor,
            },
          };
        }

        case 'INSERT_CODE': {
          const payload = validateInsertCodePayload(msg.payload);
          const tab = await this.resolveTargetTab(msg.tabId);
          const detection = await this.sendToTabContent<EditorDetectionResult | null>(tab, {
            type: 'DETECT_EDITOR',
          });
          if (!detection || !detection.detected) {
            throw new CodePilotError(
              'EDITOR',
              'EDITOR_NOT_DETECTED',
              'No supported code editor was detected on the active page.'
            );
          }
          if (!detection.supportsDirectInsertion) {
            throw new CodePilotError(
              'EDITOR',
              'EDITOR_RESTRICTED',
              detection.reason || 'Direct insertion into this editor is restricted by the page.'
            );
          }

          if (
            detection.kind === 'ace' ||
            detection.kind === 'monaco' ||
            detection.kind === 'codemirror5' ||
            detection.kind === 'codemirror6'
          ) {
            const mainResult = await this.insertCodeInMainWorld(tab.id!, payload.code);
            if (mainResult?.inserted) {
              return { ok: true, data: mainResult };
            }
          }

          const domResult = await this.sendToTabContent<InsertCodeResult>(tab, {
            type: 'INSERT_CODE',
            payload,
          });
          return { ok: domResult.inserted, data: domResult };
        }

        case 'GET_EXECUTION_OUTPUT': {
          const tab = await this.resolveTargetTab(msg.tabId);
          const data = await this.sendToTabContent(tab, { type: 'GET_EXECUTION_OUTPUT' });
          return { ok: true, data };
        }

        case 'INJECT_CONTENT_SCRIPT': {
          const tab = await this.resolveTargetTab(msg.tabId);
          if (typeof tab.id !== 'number' || isRestrictedBrowserUrl(tab.url)) {
            throw new CodePilotError('BROWSER', 'UNSUPPORTED_WEBSITE', 'Cannot attach to this tab.');
          }
          await this.ensureContentScript(tab.id);
          return { ok: true, data: { injected: true } };
        }

        case 'AI_TEST_CONNECTION': {
          const settings = await loadSettings();
          const status = await this.aiClient.testConnection(settings.ai);
          await this.persistConnectionStatus(status);
          return { ok: true, data: status };
        }

        case 'AI_LIST_MODELS': {
          const settings = await loadSettings();
          const models = await this.aiClient.listModels(settings.ai);
          return { ok: true, data: models };
        }

        case 'CONNECTION_STATUS': {
          const store = chrome.storage.session ?? chrome.storage.local;
          const stored = await store.get(STORAGE_KEYS.CONNECTION_STATUS);
          if (stored[STORAGE_KEYS.CONNECTION_STATUS]) {
            return { ok: true, data: stored[STORAGE_KEYS.CONNECTION_STATUS] };
          }
          const settings = await loadSettings();
          const endpoint =
            settings.ai.mode === 'cloud' ? settings.ai.cloud.endpoint : settings.ai.local.endpoint;
          const model =
            settings.ai.mode === 'cloud' ? settings.ai.cloud.model : settings.ai.local.model;
          const initialStatus: ConnectionStatusInfo = {
            state: 'disconnected',
            mode: settings.ai.mode,
            endpoint,
            model,
            availableModels: [],
            lastCheckedAt: null,
          };
          return { ok: true, data: initialStatus };
        }

        case 'AI_REQUEST': {
          const payload = msg.payload as AIRequestPayload;
          const result = await this.executeAIRequest(payload);
          return { ok: true, data: result };
        }

        case 'AI_CANCEL': {
          const requestId = (msg.payload as { requestId?: string } | undefined)?.requestId;
          const cancelled = requestId ? this.aiClient.cancelRequest(requestId) : false;
          return { ok: true, data: { cancelled } };
        }

        default:
          throw new CodePilotError('VALIDATION', 'UNHANDLED_MESSAGE', `Unsupported message type: ${msg.type}`);
      }
    } catch (err) {
      return {
        ok: false,
        error: serializeError(err, 'BROWSER'),
      };
    }
  }

  public handlePort(port: chrome.runtime.Port): void {
    if (port.name !== 'codepilot-ai-stream') return;

    let activeRequestId: string | null = null;

    port.onDisconnect.addListener(() => {
      if (activeRequestId) {
        this.aiClient.cancelRequest(activeRequestId);
        activeRequestId = null;
      }
    });

    port.onMessage.addListener((rawMsg: unknown) => {
      if (!isValidExtensionMessage(rawMsg)) return;
      const msg = rawMsg as ExtensionMessage<AIRequestPayload>;
      if (msg.type === 'AI_CANCEL') {
        const cancelId = (msg.payload as unknown as { requestId?: string })?.requestId;
        if (cancelId) this.aiClient.cancelRequest(cancelId);
        return;
      }
      if (msg.type !== 'AI_REQUEST' || !msg.payload) return;

      const payload = msg.payload;
      activeRequestId = payload.requestId;

      void this.executeAIRequest(payload, (delta) => {
        try {
          port.postMessage({
            type: 'AI_RESPONSE',
            requestId: payload.requestId,
            delta,
            done: false,
          });
        } catch {
          // Port disconnected
        }
      })
        .then((result) => {
          try {
            port.postMessage({
              type: 'AI_RESPONSE',
              requestId: payload.requestId,
              done: true,
              ...result,
            });
          } catch {
            // Port disconnected
          }
        })
        .catch((err) => {
          try {
            port.postMessage({
              type: 'AI_RESPONSE',
              requestId: payload.requestId,
              done: true,
              error: serializeError(err, 'AI'),
            });
          } catch {
            // Port disconnected
          }
        })
        .finally(() => {
          if (activeRequestId === payload.requestId) {
            activeRequestId = null;
          }
        });
    });
  }
}
