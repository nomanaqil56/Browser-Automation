import { parseAgentMarkdown } from '@/agent/agent-md-parser';
import { AutonomousExecutionEngine } from '@/agent/execution-engine';
import { assessVisionCapability } from '@/ai/vision-capability';
import { AIClient } from '@/ai/ai-client';
import { NativeCompanionBridge } from '@/computer-use';
import {
  buildChatMessages,
  buildDebugMessages,
  buildExplanationMessages,
  buildSolutionMessages,
} from '@/ai/prompts/coding-prompts';
import {
  parseDebugResponse,
  parseExplanationResponse,
  parseSolutionResponse,
} from '@/ai/response-parser';
import { BrowserTabController } from '@/browser/tab-controller';
import { debugCode } from '@/coding/code-debugger';
import { explainCode } from '@/coding/code-explainer';
import { generateSolution } from '@/coding/solution-generator';
import { GeminiWebBridge } from '@/gemini/gemini-bridge';
import { DEFAULT_LOCAL_ENDPOINT, GEMINI_APP_URL, STORAGE_KEYS } from '@/shared/constants';
import { CodePilotError, serializeError } from '@/shared/errors';
import { validateMessageSender } from '@/shared/security';
import type {
  AIModelInfo,
  AIRequestPayload,
  AutonomousSessionState,
  ConnectionStatusInfo,
  EditorDetectionResult,
  ExtensionMessage,
  GeminiTabStatus,
  InsertCodeResult,
  MessageResponse,
  PageContextSnapshot,
  ProposedAction,
  ProviderAvailabilityInfo,
} from '@/shared/types';
import { isValidExtensionMessage, validateInsertCodePayload } from '@/shared/validators';
import { loadAgentMarkdown, saveAgentMarkdown } from '@/storage/agent-storage';
import { loadPageContext, savePageContext } from '@/storage/session-manager';
import { loadSettings } from '@/storage/settings';
import { isRestrictedBrowserUrl } from './permissions';

function mapGeminiStatusToConnection(g: GeminiTabStatus): ConnectionStatusInfo {
  const mappedState: ConnectionStatusInfo['state'] =
    g.state === 'connected' || g.state === 'generating'
      ? 'connected'
      : g.state === 'unauthenticated' || g.state === 'blocked_captcha'
        ? 'auth_failed'
        : g.state === 'tab_not_found'
          ? 'disconnected'
          : g.state === 'connecting'
            ? 'connecting'
            : 'request_failed';

  return {
    state: mappedState,
    mode: 'gemini_web',
    endpoint: g.url || GEMINI_APP_URL,
    model: 'Gemini Web Session',
    availableModels: [],
    lastCheckedAt: g.lastCheckedAt,
    errorMessage: g.errorMessage,
    geminiStatus: g,
  };
}

export class BackgroundMessageRouter {
  private readonly aiClient = new AIClient();
  public readonly geminiBridge = new GeminiWebBridge();
  public readonly tabController = new BrowserTabController();
  public readonly nativeBridge = new NativeCompanionBridge();
  public readonly executionEngine: AutonomousExecutionEngine;

  constructor() {
    this.executionEngine = new AutonomousExecutionEngine({
      geminiBridge: this.geminiBridge,
      tabController: this.tabController,
      aiClient: this.aiClient,
      nativeBridge: this.nativeBridge,
      insertCodeViaMainWorld: (tabId, code) => this.insertCodeInMainWorld(tabId, code),
      onStateChange: (state) => {
        void chrome.runtime
          .sendMessage({
            type: 'AGENT_STATE_CHANGED',
            payload: state,
          })
          .catch(() => undefined);
      },
    });
  }

  public async reconcileOnStartup(): Promise<AutonomousSessionState | null> {
    return this.executionEngine.hydrateOrReconcile();
  }

  private async resolveTargetTab(explicitTabId?: number): Promise<chrome.tabs.Tab> {
    return this.tabController.resolveTargetTab(explicitTabId);
  }

  private async ensureContentScript(tabId: number): Promise<void> {
    return this.tabController.ensureContentScript(tabId);
  }

  private async sendToTabContent<T>(tab: chrome.tabs.Tab, message: ExtensionMessage): Promise<T> {
    return this.tabController.sendToTab<T>(tab, message);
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

  private async executeViaGeminiWeb(payload: AIRequestPayload): Promise<Record<string, unknown>> {
    const settings = await loadSettings();
    const timeoutMs = settings.ai.geminiWeb.responseTimeoutMs;
    const preferredTabId = settings.ai.geminiWeb.preferredTabId;

    switch (payload.task) {
      case 'solve': {
        if (!payload.problem) {
          throw new CodePilotError(
            'PROBLEM',
            'PROBLEM_INCOMPLETE',
            'Read or enter a coding problem before generating a solution.'
          );
        }
        const messages = buildSolutionMessages(payload.problem, payload.language, payload.prompt);
        const prompt = messages.map((m) => m.content).join('\n\n');
        const completion = await this.geminiBridge.sendPrompt({
          prompt,
          preferredTabId,
          timeoutMs,
        });
        const solution = parseSolutionResponse(completion.text, payload.language);
        return {
          task: 'solve',
          fullText: completion.text,
          solution,
          model: 'Gemini Web Session',
        };
      }

      case 'explain': {
        if (!payload.code?.trim()) {
          throw new CodePilotError('VALIDATION', 'EMPTY_CODE', 'Provide code before asking for an explanation.');
        }
        const messages = buildExplanationMessages({
          code: payload.code,
          language: payload.language,
          problem: payload.problem,
          includeEdgeCases: settings.general.includeEdgeCasesInExplanation,
        });
        const prompt = messages.map((m) => m.content).join('\n\n');
        const completion = await this.geminiBridge.sendPrompt({
          prompt,
          preferredTabId,
          timeoutMs,
        });
        const explanation = parseExplanationResponse(completion.text);
        return {
          task: 'explain',
          fullText: completion.text,
          explanation,
          model: 'Gemini Web Session',
        };
      }

      case 'debug': {
        if (!payload.code?.trim()) {
          throw new CodePilotError('VALIDATION', 'EMPTY_CODE', 'Provide code before running debugging analysis.');
        }
        const messages = buildDebugMessages({
          code: payload.code,
          language: payload.language,
          problem: payload.problem,
          compilerOutput: payload.compilerOutput,
          runtimeErrors: payload.runtimeErrors,
          expectedOutput: payload.expectedOutput,
          actualOutput: payload.actualOutput,
        });
        const prompt = messages.map((m) => m.content).join('\n\n');
        const completion = await this.geminiBridge.sendPrompt({
          prompt,
          preferredTabId,
          timeoutMs,
        });
        const debug = parseDebugResponse(completion.text);
        return {
          task: 'debug',
          fullText: completion.text,
          debug,
          model: 'Gemini Web Session',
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
        const prompt = messages.map((m) => `${m.role.toUpperCase()}: ${m.content}`).join('\n\n');
        const completion = await this.geminiBridge.sendPrompt({
          prompt,
          preferredTabId,
          timeoutMs,
        });
        return {
          task: 'chat',
          fullText: completion.text,
          model: 'Gemini Web Session',
        };
      }
    }
  }

  public async executeAIRequest(
    payload: AIRequestPayload,
    onDelta?: (delta: string, accumulated: string) => void
  ): Promise<Record<string, unknown>> {
    const settings = await loadSettings();
    if (settings.ai.mode === 'gemini_web') {
      return this.executeViaGeminiWeb(payload);
    }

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
      validateMessageSender(msg.type, sender);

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
          if (settings.ai.mode === 'gemini_web') {
            const gStatus = await this.geminiBridge.checkStatus(settings.ai.geminiWeb.preferredTabId);
            const conn = mapGeminiStatusToConnection(gStatus);
            await this.persistConnectionStatus(conn);
            return { ok: true, data: conn };
          }
          const status = await this.aiClient.testConnection(settings.ai);
          await this.persistConnectionStatus(status);
          return { ok: true, data: status };
        }

        case 'AI_LIST_MODELS': {
          const settings = await loadSettings();
          if (settings.ai.mode === 'gemini_web') {
            return {
              ok: true,
              data: [{ id: 'Gemini Web Session', ownedBy: 'google-browser-session' }],
            };
          }
          const models = await this.aiClient.listModels(settings.ai);
          return { ok: true, data: models };
        }

        case 'AI_DETECT_PROVIDERS': {
          const settings = await loadSettings();
          const gStatus = await this.geminiBridge.checkStatus(
            settings.ai.geminiWeb.preferredTabId
          );
          const geminiReady = Boolean(gStatus.authenticated && gStatus.interfaceReady);

          if (settings.ai.mode === 'gemini_web') {
            await this.persistConnectionStatus(mapGeminiStatusToConnection(gStatus));
          }

          let localModels: AIModelInfo[] = [];
          let localReady = false;
          const localEndpoint = settings.ai.local.endpoint.trim() || DEFAULT_LOCAL_ENDPOINT;
          try {
            const timeoutSignal =
              typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
                ? AbortSignal.timeout(1500)
                : undefined;
            localModels = await this.aiClient.listModels(
              {
                ...settings.ai,
                mode: 'local',
                local: { ...settings.ai.local, endpoint: localEndpoint },
              },
              timeoutSignal
            );
            localReady = localModels.length > 0;
          } catch {
            localReady = false;
            localModels = [];
          }

          const cloudConfigured = Boolean(
            settings.ai.cloud.endpoint.trim() &&
              settings.ai.cloud.model.trim() &&
              settings.ai.cloud.apiKey.trim()
          );

          const visionCapability = assessVisionCapability(settings.ai, localModels);

          const availability: ProviderAvailabilityInfo = {
            activeMode: settings.ai.mode,
            activeSupportsVision: visionCapability.supportsVision,
            visionReason: visionCapability.reason,
            recommendedVisionModel: visionCapability.recommendedModel,
            geminiReady,
            geminiState: gStatus.state,
            localReady,
            localEndpoint,
            localModels,
            cloudConfigured,
            recommendedMode: geminiReady
              ? 'gemini_web'
              : localReady
                ? 'local'
                : settings.ai.mode,
          };
          return { ok: true, data: availability };
        }

        case 'CONNECTION_STATUS': {
          const store = chrome.storage.session ?? chrome.storage.local;
          const stored = await store.get(STORAGE_KEYS.CONNECTION_STATUS);
          const settings = await loadSettings();
          if (stored[STORAGE_KEYS.CONNECTION_STATUS]) {
            const existing = stored[STORAGE_KEYS.CONNECTION_STATUS] as ConnectionStatusInfo;
            if (existing.mode === settings.ai.mode) {
              return { ok: true, data: existing };
            }
          }
          if (settings.ai.mode === 'gemini_web') {
            const gStatus = await this.geminiBridge.checkStatus(settings.ai.geminiWeb.preferredTabId);
            const conn = mapGeminiStatusToConnection(gStatus);
            await this.persistConnectionStatus(conn);
            return { ok: true, data: conn };
          }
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
          const settings = await loadSettings();
          if (settings.ai.mode === 'gemini_web') {
            const cancelled = await this.geminiBridge.cancelPrompt(settings.ai.geminiWeb.preferredTabId);
            return { ok: true, data: { cancelled } };
          }
          const requestId = (msg.payload as { requestId?: string } | undefined)?.requestId;
          const cancelled = requestId ? this.aiClient.cancelRequest(requestId) : false;
          return { ok: true, data: { cancelled } };
        }

        // === GEMINI WEB SESSION ROUTES ===
        case 'GEMINI_CHECK_STATUS': {
          const settings = await loadSettings();
          const preferred =
            (msg.payload as { tabId?: number } | undefined)?.tabId ??
            settings.ai.geminiWeb.preferredTabId;
          const status = await this.geminiBridge.checkStatus(preferred);
          if (settings.ai.mode === 'gemini_web') {
            await this.persistConnectionStatus(mapGeminiStatusToConnection(status));
          }
          return { ok: true, data: status };
        }

        case 'GEMINI_OPEN_TAB': {
          const settings = await loadSettings();
          const tab = await this.geminiBridge.openOrFocusGeminiTab(
            settings.ai.geminiWeb.preferredTabId
          );
          return { ok: true, data: { tabId: tab.id ?? null, url: tab.url ?? GEMINI_APP_URL } };
        }

        case 'GEMINI_FIND_TABS': {
          const tabs = await this.geminiBridge.listGeminiTabs();
          return { ok: true, data: tabs };
        }

        case 'GEMINI_SEND_PROMPT': {
          const settings = await loadSettings();
          const payload = (msg.payload ?? {}) as {
            prompt?: string;
            preferredTabId?: number | null;
            startNewChat?: boolean;
            timeoutMs?: number;
          };
          if (!payload.prompt?.trim()) {
            throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'Prompt text is required.');
          }
          const result = await this.geminiBridge.sendPrompt({
            prompt: payload.prompt,
            preferredTabId: payload.preferredTabId ?? settings.ai.geminiWeb.preferredTabId,
            startNewChat: payload.startNewChat,
            timeoutMs: payload.timeoutMs ?? settings.ai.geminiWeb.responseTimeoutMs,
          });
          return { ok: true, data: result };
        }

        case 'GEMINI_CANCEL_PROMPT': {
          const settings = await loadSettings();
          const cancelled = await this.geminiBridge.cancelPrompt(
            settings.ai.geminiWeb.preferredTabId
          );
          return { ok: true, data: { cancelled } };
        }

        case 'GEMINI_NEW_CHAT': {
          const settings = await loadSettings();
          const started = await this.geminiBridge.startNewChat(
            settings.ai.geminiWeb.preferredTabId
          );
          return { ok: true, data: { started } };
        }

        // === BROWSER CONTROLLER ROUTES ===
        case 'BROWSER_LIST_TABS': {
          const tabs = await this.tabController.listTabs();
          return { ok: true, data: tabs };
        }

        case 'BROWSER_OBSERVE_PAGE': {
          const tab = await this.resolveTargetTab(msg.tabId);
          const obs = await this.tabController.observePage(tab.id!);
          return { ok: true, data: obs };
        }

        case 'BROWSER_EXECUTE_ACTION': {
          const payload = (msg.payload ?? {}) as { action?: ProposedAction; tabId?: number };
          if (!payload.action) {
            throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'Action payload required.');
          }
          const settings = await loadSettings();
          const tab = await this.resolveTargetTab(payload.tabId ?? msg.tabId);
          const result = await this.tabController.executeAction({
            tabId: tab.id!,
            action: payload.action,
            insertCodeViaMainWorld: (tid, code) => this.insertCodeInMainWorld(tid, code),
            enableScreenshots: settings.agent.enableScreenshots,
          });
          return { ok: true, data: result };
        }

        // === AUTONOMOUS AGENT ORCHESTRATOR ROUTES ===
        case 'AGENT_GET_STATE': {
          const state = await this.executionEngine.hydrateOrReconcile();
          return { ok: true, data: state };
        }

        case 'AGENT_START_TASK': {
          const payload = (msg.payload ?? {}) as {
            objective?: string;
            targetTabId?: number | null;
            geminiTabId?: number | null;
            startUrl?: string;
          };
          const state = await this.executionEngine.startTask({
            objective: payload.objective ?? '',
            targetTabId: payload.targetTabId ?? msg.tabId ?? null,
            geminiTabId: payload.geminiTabId ?? null,
            startUrl: payload.startUrl,
          });
          return { ok: true, data: state };
        }

        case 'AGENT_PAUSE': {
          const state = await this.executionEngine.pause();
          return { ok: true, data: state };
        }

        case 'AGENT_RESUME': {
          const state = await this.executionEngine.resume();
          return { ok: true, data: state };
        }

        case 'AGENT_RETRY': {
          const state = await this.executionEngine.retryCurrentTask();
          return { ok: true, data: state };
        }

        case 'AGENT_STOP': {
          const reason = (msg.payload as { reason?: string } | undefined)?.reason;
          const state = await this.executionEngine.emergencyStop(reason);
          return { ok: true, data: state };
        }

        case 'AGENT_CLEAR_SESSION': {
          await this.executionEngine.clearSession();
          return { ok: true, data: null };
        }

        case 'AGENT_RESOLVE_APPROVAL': {
          const approved = Boolean((msg.payload as { approved?: boolean } | undefined)?.approved);
          const state = await this.executionEngine.resolveApproval(approved);
          return { ok: true, data: state };
        }

        case 'AGENT_SUBMIT_USER_INPUT': {
          const payload = (msg.payload ?? {}) as {
            value?: string;
            cancelled?: boolean;
            submitWithEnter?: boolean;
          };
          const state = await this.executionEngine.submitUserInput(payload);
          return { ok: true, data: state };
        }

        // === WINDOWS NATIVE COMPUTER-USE COMPANION ROUTES ===
        case 'COMPANION_CHECK_STATUS': {
          const verifyCapture = Boolean(
            (msg.payload as { verifyCapture?: boolean } | undefined)?.verifyCapture
          );
          const status = await this.nativeBridge.checkStatus({ verifyCapture });
          return { ok: true, data: status };
        }

        case 'COMPANION_CAPTURE_SCREEN': {
          const cap = await this.nativeBridge.captureScreen({
            scope: 'browser_window',
            maxWidth: 1024,
            quality: 75,
          });
          return { ok: true, data: cap };
        }

        case 'COMPANION_EMERGENCY_STOP': {
          const state = await this.executionEngine.emergencyStop(
            'Emergency stop triggered for Desktop Companion.'
          );
          return { ok: true, data: state };
        }

        case 'AGENT_RESOLVE_CONTEXT_PREVIEW': {
          const approved = Boolean((msg.payload as { approved?: boolean } | undefined)?.approved);
          const state = await this.executionEngine.resolveContextPreview(approved);
          return { ok: true, data: state };
        }

        case 'AGENT_RESOLVE_PROVIDER_FALLBACK': {
          const approved = Boolean((msg.payload as { approved?: boolean } | undefined)?.approved);
          const state = await this.executionEngine.resolveProviderFallback(approved);
          return { ok: true, data: state };
        }

        case 'AGENT_GET_AGENT_MD': {
          const markdown = await loadAgentMarkdown();
          const parsed = parseAgentMarkdown(markdown);
          return { ok: true, data: { markdown, parsed } };
        }

        case 'AGENT_UPDATE_AGENT_MD': {
          const markdown = (msg.payload as { markdown?: string } | undefined)?.markdown ?? '';
          const saved = await saveAgentMarkdown(markdown);
          return { ok: true, data: saved };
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

    try {
      validateMessageSender('AI_REQUEST', port.sender);
    } catch {
      try {
        port.disconnect();
      } catch {
        // Ignore disconnect error
      }
      return;
    }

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
      try {
        validateMessageSender(msg.type, port.sender);
      } catch {
        return;
      }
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
