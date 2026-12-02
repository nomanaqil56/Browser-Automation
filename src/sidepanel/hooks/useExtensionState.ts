import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import { formatUserFriendlyError, serializeError } from '@/shared/errors';
import type {
  AIModelInfo,
  AIRequestPayload,
  ChatMessage,
  ConnectionStatusInfo,
  ConversationSession,
  DebugResponse,
  ExplanationResponse,
  ExtensionMessage,
  ExtensionSettings,
  ExtractedProblem,
  InsertCodeResult,
  MessageResponse,
  PageContextSnapshot,
  SolutionResponse,
  SupportedLanguage,
} from '@/shared/types';
import { clearRecentProblems, loadRecentProblems, recordProblem } from '@/storage/history';
import {
  appendMessage,
  clearAllSessions,
  createSession,
  deleteSession,
  getActiveSessionId,
  getOrCreateSessionForProblem,
  loadSessions,
  setActiveSessionId,
  updateSessionMessage,
  updateSessionProblem,
  updateWorkspaceCode,
} from '@/storage/session-manager';
import { loadSettings, saveSettings } from '@/storage/settings';

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function sendRuntimeMessage<T>(message: ExtensionMessage): Promise<T> {
  const response = (await chrome.runtime.sendMessage(message)) as MessageResponse<T> | undefined;
  if (!response) {
    throw new Error('No response from extension background service worker.');
  }
  if (!response.ok) {
    throw new Error(formatUserFriendlyError(response.error));
  }
  return response.data as T;
}

export function useExtensionState() {
  const [settings, setSettingsState] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatusInfo>({
    state: 'disconnected',
    mode: 'local',
    endpoint: DEFAULT_SETTINGS.ai.local.endpoint,
    model: '',
    availableModels: [],
    lastCheckedAt: null,
  });
  const [pageContext, setPageContext] = useState<PageContextSnapshot | null>(null);
  const [sessions, setSessions] = useState<ConversationSession[]>([]);
  const [activeSession, setActiveSession] = useState<ConversationSession | null>(null);
  const [recentProblems, setRecentProblems] = useState<ExtractedProblem[]>([]);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isReadingPage, setIsReadingPage] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  const activeRequestIdRef = useRef<string | null>(null);
  const activePortRef = useRef<chrome.runtime.Port | null>(null);

  const syncThemeClass = useCallback((theme: 'dark' | 'light') => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', theme === 'dark');
    }
  }, []);

  const refreshSessionsAndHistory = useCallback(async (preferredId?: string, defaultLang?: SupportedLanguage) => {
    const [loadedSessions, loadedHistory, storedActiveId] = await Promise.all([
      loadSessions(),
      loadRecentProblems(),
      getActiveSessionId(),
    ]);
    setRecentProblems(loadedHistory);

    if (loadedSessions.length === 0) {
      const fresh = await createSession({ language: defaultLang ?? settings.general.defaultLanguage });
      setSessions([fresh]);
      setActiveSession(fresh);
      return fresh;
    }

    setSessions(loadedSessions);
    const targetId = preferredId ?? storedActiveId;
    const found = loadedSessions.find((s) => s.id === targetId) ?? loadedSessions[0] ?? null;
    if (found) {
      setActiveSession(found);
      await setActiveSessionId(found.id);
    }
    return found;
  }, [settings.general.defaultLanguage]);

  const refreshPageContext = useCallback(async (forceRead = false) => {
    setIsReadingPage(true);
    try {
      const msgType = forceRead ? 'READ_PROBLEM' : 'GET_PAGE_CONTEXT';
      const snapshot = await sendRuntimeMessage<PageContextSnapshot>({ type: msgType });
      setPageContext(snapshot);

      if (snapshot.problem) {
        const updatedHistory = await recordProblem(snapshot.problem);
        setRecentProblems(updatedHistory);

        const lang = snapshot.detectedLanguage ?? snapshot.problem.detectedLanguage ?? settings.general.defaultLanguage;
        const session = await getOrCreateSessionForProblem(snapshot.problem, lang);
        const allSessions = await loadSessions();
        setSessions(allSessions);
        setActiveSession(session);
      }
      if (snapshot.error && forceRead) {
        setErrorBanner(snapshot.error);
      } else if (forceRead) {
        setErrorBanner(null);
      }
      return snapshot;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (forceRead) {
        setErrorBanner(msg);
      }
      return null;
    } finally {
      setIsReadingPage(false);
    }
  }, [settings.general.defaultLanguage]);

  const testConnection = useCallback(async (overrideSettings?: ExtensionSettings) => {
    const activeSettings = overrideSettings ?? settings;
    const endpoint =
      activeSettings.ai.mode === 'cloud'
        ? activeSettings.ai.cloud.endpoint
        : activeSettings.ai.local.endpoint;
    const model =
      activeSettings.ai.mode === 'cloud'
        ? activeSettings.ai.cloud.model
        : activeSettings.ai.local.model;

    setConnectionStatus((prev) => ({
      ...prev,
      state: 'connecting',
      mode: activeSettings.ai.mode,
      endpoint,
      model,
      errorMessage: undefined,
    }));

    try {
      const status = await sendRuntimeMessage<ConnectionStatusInfo>({ type: 'AI_TEST_CONNECTION' });
      setConnectionStatus(status);

      // Auto-select discovered model if user hasn't picked one yet
      if (status.state === 'connected' && status.model && !model.trim()) {
        const nextSettings: ExtensionSettings = {
          ...activeSettings,
          ai: {
            ...activeSettings.ai,
            [activeSettings.ai.mode]: {
              ...activeSettings.ai[activeSettings.ai.mode],
              model: status.model,
            },
          },
        };
        const saved = await saveSettings(nextSettings);
        setSettingsState(saved);
      }
      return status;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failed: ConnectionStatusInfo = {
        state: 'request_failed',
        mode: activeSettings.ai.mode,
        endpoint,
        model,
        availableModels: [],
        lastCheckedAt: Date.now(),
        errorMessage: msg,
      };
      setConnectionStatus(failed);
      return failed;
    }
  }, [settings]);

  const discoverModels = useCallback(async (): Promise<AIModelInfo[]> => {
    const models = await sendRuntimeMessage<AIModelInfo[]>({ type: 'AI_LIST_MODELS' });
    setConnectionStatus((prev) => ({
      ...prev,
      availableModels: models,
    }));
    return models;
  }, []);

  useEffect(() => {
    let mounted = true;
    async function init() {
      try {
        const loadedSettings = await loadSettings();
        if (!mounted) return;
        setSettingsState(loadedSettings);
        syncThemeClass(loadedSettings.general.theme);

        await refreshSessionsAndHistory(undefined, loadedSettings.general.defaultLanguage);
        if (!mounted) return;

        // Unblock UI immediately after fast storage hydration; probe tab & AI asynchronously
        setIsInitializing(false);

        try {
          const cachedStatus = await sendRuntimeMessage<ConnectionStatusInfo>({ type: 'CONNECTION_STATUS' });
          if (mounted) setConnectionStatus(cachedStatus);
        } catch {
          // Ignore on non-extension environment
        }

        void Promise.all([
          refreshPageContext(false),
          testConnection(loadedSettings),
        ]);
      } catch (err) {
        if (mounted) {
          setErrorBanner(formatUserFriendlyError(serializeError(err, 'STORAGE')));
          setIsInitializing(false);
        }
      }
    }
    void init();
    return () => {
      mounted = false;
    };
    // Run once on mount to hydrate side panel state
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listen for live DOM / navigation updates from content script & background
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime?.onMessage) return;
    const listener = (message: unknown) => {
      if (typeof message !== 'object' || message === null) return;
      const msg = message as { type?: string; payload?: Record<string, unknown> };
      if (msg.type === 'PROBLEM_DETECTED' && msg.payload) {
        if (msg.payload.tabUpdated || msg.payload.tabActivated) {
          if (settings.general.autoDetectOnNavigation) {
            void refreshPageContext(false);
          }
          return;
        }
        const snapshot = msg.payload as unknown as PageContextSnapshot;
        setPageContext(snapshot);
        if (snapshot.problem && settings.general.autoDetectOnNavigation) {
          void recordProblem(snapshot.problem).then(setRecentProblems);
          const lang =
            snapshot.detectedLanguage ??
            snapshot.problem.detectedLanguage ??
            settings.general.defaultLanguage;
          void getOrCreateSessionForProblem(snapshot.problem, lang).then(async (session) => {
            setActiveSession(session);
            setSessions(await loadSessions());
          });
        }
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => chrome.runtime.onMessage.removeListener(listener);
  }, [refreshPageContext, settings.general.autoDetectOnNavigation, settings.general.defaultLanguage]);

  const updateSettingsAndSave = useCallback(
    async (next: ExtensionSettings, retestAi = false) => {
      const saved = await saveSettings(next);
      setSettingsState(saved);
      syncThemeClass(saved.general.theme);
      setStatusNotice('Settings saved.');
      setTimeout(() => setStatusNotice(null), 2500);
      if (retestAi) {
        await testConnection(saved);
      }
      return saved;
    },
    [syncThemeClass, testConnection]
  );

  const startNewSession = useCallback(
    async (problemOverride?: ExtractedProblem | null) => {
      const problem = problemOverride === undefined ? pageContext?.problem ?? null : problemOverride;
      const language =
        pageContext?.detectedLanguage ??
        problem?.detectedLanguage ??
        settings.general.defaultLanguage;
      const created = await createSession({ problem, language });
      setSessions(await loadSessions());
      setActiveSession(created);
      setErrorBanner(null);
      return created;
    },
    [pageContext, settings.general.defaultLanguage]
  );

  const selectSession = useCallback(async (sessionId: string) => {
    const list = await loadSessions();
    const target = list.find((s) => s.id === sessionId);
    if (target) {
      await setActiveSessionId(target.id);
      setActiveSession(target);
      setSessions(list);
    }
  }, []);

  const removeSessionById = useCallback(async (sessionId: string) => {
    const remaining = await deleteSession(sessionId);
    if (remaining.length === 0) {
      const fresh = await createSession({ language: settings.general.defaultLanguage });
      setSessions([fresh]);
      setActiveSession(fresh);
      return;
    }
    setSessions(remaining);
    if (activeSession?.id === sessionId) {
      setActiveSession(remaining[0] ?? null);
      if (remaining[0]) await setActiveSessionId(remaining[0].id);
    }
  }, [activeSession?.id, settings.general.defaultLanguage]);

  const clearHistory = useCallback(async () => {
    await clearAllSessions();
    await clearRecentProblems();
    setRecentProblems([]);
    const fresh = await createSession({ language: settings.general.defaultLanguage });
    setSessions([fresh]);
    setActiveSession(fresh);
    setStatusNotice('Conversation and problem history cleared.');
    setTimeout(() => setStatusNotice(null), 2500);
  }, [settings.general.defaultLanguage]);

  const setLanguage = useCallback(
    async (language: SupportedLanguage) => {
      if (!activeSession) return;
      const updated = await updateWorkspaceCode(activeSession.id, activeSession.workspaceCode, language);
      setActiveSession(updated);
      setSessions(await loadSessions());
    },
    [activeSession]
  );

  const setWorkspaceCode = useCallback(
    async (code: string) => {
      if (!activeSession) return;
      const updated = await updateWorkspaceCode(activeSession.id, code);
      setActiveSession(updated);
    },
    [activeSession]
  );

  const updateProblemDetails = useCallback(
    async (problem: ExtractedProblem) => {
      setPageContext((prev) =>
        prev
          ? { ...prev, problem, lastUpdatedAt: Date.now() }
          : {
              tabId: 0,
              url: problem.sourceUrl,
              title: problem.title,
              platform: 'generic',
              adapterName: 'Manual Entry',
              contentScriptReady: false,
              problem,
              detectedLanguage: problem.detectedLanguage,
              editor: null,
              executionOutput: null,
              lastUpdatedAt: Date.now(),
            }
      );
      await recordProblem(problem);
      setRecentProblems(await loadRecentProblems());
      if (activeSession) {
        const updated = await updateSessionProblem(activeSession.id, problem);
        setActiveSession(updated);
        setSessions(await loadSessions());
      }
      setStatusNotice('Problem details updated.');
      setTimeout(() => setStatusNotice(null), 2500);
    },
    [activeSession]
  );

  const runAIAction = useCallback(
    async (params: {
      task: AIRequestPayload['task'];
      userDisplayText: string;
      prompt?: string;
      code?: string;
      problemOverride?: ExtractedProblem | null;
      compilerOutput?: string;
      runtimeErrors?: string;
      expectedOutput?: string;
      actualOutput?: string;
    }) => {
      let session = activeSession;
      if (!session) {
        session = await createSession({ language: settings.general.defaultLanguage });
      }

      const requestId = createId('req');
      activeRequestIdRef.current = requestId;
      setIsGenerating(true);
      setErrorBanner(null);

      const userMsg: ChatMessage = {
        id: createId('msg-u'),
        role: 'user',
        content: params.userDisplayText,
        timestamp: Date.now(),
        actionType: params.task,
      };
      const assistantMsgId = createId('msg-a');
      const placeholderAssistant: ChatMessage = {
        id: assistantMsgId,
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        actionType: params.task,
        isStreaming: true,
      };

      session = await appendMessage(session.id, userMsg);
      session = await appendMessage(session.id, placeholderAssistant);
      setActiveSession(session);

      const problemToUse =
        params.problemOverride !== undefined
          ? params.problemOverride
          : session.problem ?? pageContext?.problem ?? null;

      const payload: AIRequestPayload = {
        requestId,
        task: params.task,
        sessionId: session.id,
        prompt: params.prompt,
        problem: problemToUse,
        language: session.selectedLanguage,
        code: params.code ?? session.workspaceCode,
        compilerOutput: params.compilerOutput,
        runtimeErrors: params.runtimeErrors,
        expectedOutput: params.expectedOutput,
        actualOutput: params.actualOutput,
        history: session.messages
          .filter((m) => !m.isStreaming && m.id !== userMsg.id && m.content.trim().length > 0)
          .slice(-10)
          .map((m) => ({
            role: m.role === 'user' ? 'user' : 'assistant',
            content: m.content,
          })),
        stream: settings.general.streamResponses,
      };

      const finishWithResult = async (result: {
        fullText?: string;
        solution?: SolutionResponse;
        explanation?: ExplanationResponse;
        debug?: DebugResponse;
        usage?: ChatMessage['usage'];
      }) => {
        let displayContent = result.fullText ?? '';
        let nextWorkspaceCode = session!.workspaceCode;

        if (result.solution) {
          displayContent = [
            `**Approach:** ${result.solution.approach}`,
            `**Complexity:** Time \`${result.solution.timeComplexity}\` | Space \`${result.solution.spaceComplexity}\``,
            `\`\`\`${result.solution.language.toLowerCase()}\n${result.solution.code}\n\`\`\``,
          ].join('\n\n');
          nextWorkspaceCode = result.solution.code;
        } else if (result.explanation) {
          displayContent = result.explanation.summary;
        } else if (result.debug) {
          displayContent = [
            `**Issue (${result.debug.errorType}):** ${result.debug.errorExplanation}`,
            `**Root Cause:** ${result.debug.rootCause}`,
            result.debug.correctedCode
              ? `\`\`\`${session!.selectedLanguage.toLowerCase()}\n${result.debug.correctedCode}\n\`\`\``
              : '',
          ]
            .filter(Boolean)
            .join('\n\n');
          if (result.debug.correctedCode) {
            nextWorkspaceCode = result.debug.correctedCode;
          }
        }

        let updated = await updateSessionMessage(session!.id, assistantMsgId, {
          content: displayContent,
          isStreaming: false,
          structuredSolution: result.solution,
          structuredExplanation: result.explanation,
          structuredDebug: result.debug,
          usage: result.usage,
        });

        if (nextWorkspaceCode !== session!.workspaceCode) {
          updated = await updateWorkspaceCode(session!.id, nextWorkspaceCode);
        }
        setActiveSession(updated);
        setSessions(await loadSessions());
        return result;
      };

      const finishWithError = async (errMsg: string) => {
        setErrorBanner(errMsg);
        const updated = await updateSessionMessage(session!.id, assistantMsgId, {
          content: errMsg,
          isStreaming: false,
          error: errMsg,
        });
        setActiveSession(updated);
        setSessions(await loadSessions());
      };

      try {
        if (typeof chrome !== 'undefined' && typeof chrome.runtime?.connect === 'function') {
          return await new Promise<Record<string, unknown> | null>((resolve) => {
            let settled = false;
            let streamedText = '';
            const port = chrome.runtime.connect({ name: 'codepilot-ai-stream' });
            activePortRef.current = port;

            port.onMessage.addListener((msg: Record<string, unknown>) => {
              if (msg.type !== 'AI_RESPONSE' || msg.requestId !== requestId) return;

              if (!msg.done && typeof msg.delta === 'string') {
                streamedText += msg.delta;
                setActiveSession((prev) => {
                  if (!prev || prev.id !== session!.id) return prev;
                  return {
                    ...prev,
                    messages: prev.messages.map((m) =>
                      m.id === assistantMsgId ? { ...m, content: streamedText } : m
                    ),
                  };
                });
                return;
              }

              if (msg.done) {
                settled = true;
                activePortRef.current = null;
                activeRequestIdRef.current = null;
                setIsGenerating(false);
                port.disconnect();

                if (msg.error) {
                  const friendly = formatUserFriendlyError(msg.error);
                  void finishWithError(friendly).then(() => resolve(null));
                } else {
                  void finishWithResult(msg as Parameters<typeof finishWithResult>[0]).then(resolve);
                }
              }
            });

            port.onDisconnect.addListener(() => {
              if (!settled) {
                activePortRef.current = null;
                activeRequestIdRef.current = null;
                setIsGenerating(false);
                void finishWithError('AI stream disconnected before completion.').then(() => resolve(null));
              }
            });

            port.postMessage({ type: 'AI_REQUEST', payload });
          });
        }

        // Fallback to single-shot message passing (used in test runners without chrome.runtime.connect)
        const result = await sendRuntimeMessage<Record<string, unknown>>({
          type: 'AI_REQUEST',
          payload,
        });
        await finishWithResult(result as Parameters<typeof finishWithResult>[0]);
        return result;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        await finishWithError(msg);
        return null;
      } finally {
        activeRequestIdRef.current = null;
        setIsGenerating(false);
      }
    },
    [activeSession, pageContext?.problem, settings.general.defaultLanguage, settings.general.streamResponses]
  );

  const stopGeneration = useCallback(async () => {
    const reqId = activeRequestIdRef.current;
    if (!reqId) return;
    if (activePortRef.current) {
      try {
        activePortRef.current.postMessage({ type: 'AI_CANCEL', payload: { requestId: reqId } });
        activePortRef.current.disconnect();
      } catch {
        // Ignore
      }
      activePortRef.current = null;
    } else {
      await sendRuntimeMessage({ type: 'AI_CANCEL', payload: { requestId: reqId } }).catch(() => undefined);
    }
    activeRequestIdRef.current = null;
    setIsGenerating(false);
  }, []);

  const readCodeFromPageEditor = useCallback(async (): Promise<string | null> => {
    try {
      const res = await sendRuntimeMessage<{ code: string | null }>({ type: 'GET_EDITOR_CONTENT' });
      if (typeof res.code === 'string' && activeSession) {
        const updated = await updateWorkspaceCode(activeSession.id, res.code);
        setActiveSession(updated);
        setStatusNotice('Loaded code from page editor.');
        setTimeout(() => setStatusNotice(null), 2500);
        return res.code;
      }
      setErrorBanner('No readable code found in page editor.');
      return null;
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [activeSession]);

  const insertWorkspaceCodeToPage = useCallback(async (): Promise<InsertCodeResult | null> => {
    if (!activeSession || !activeSession.workspaceCode.trim()) {
      setErrorBanner('Workspace editor is empty. Generate or write code before inserting.');
      return null;
    }
    try {
      const res = await sendRuntimeMessage<InsertCodeResult>({
        type: 'INSERT_CODE',
        payload: {
          code: activeSession.workspaceCode,
          language: activeSession.selectedLanguage,
          userConfirmed: true,
        },
      });
      setStatusNotice(res.message);
      setTimeout(() => setStatusNotice(null), 3000);
      setErrorBanner(null);
      return res;
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      return null;
    }
  }, [activeSession]);

  const refreshExecutionOutput = useCallback(async () => {
    try {
      const output = await sendRuntimeMessage<PageContextSnapshot['executionOutput']>({
        type: 'GET_EXECUTION_OUTPUT',
      });
      setPageContext((prev) => (prev ? { ...prev, executionOutput: output } : prev));
      return output;
    } catch {
      return null;
    }
  }, []);

  return {
    settings,
    connectionStatus,
    pageContext,
    sessions,
    activeSession,
    recentProblems,
    isInitializing,
    isReadingPage,
    isGenerating,
    errorBanner,
    statusNotice,
    setErrorBanner,
    setStatusNotice,
    refreshPageContext,
    testConnection,
    discoverModels,
    updateSettingsAndSave,
    startNewSession,
    selectSession,
    removeSessionById,
    clearHistory,
    setLanguage,
    setWorkspaceCode,
    updateProblemDetails,
    runAIAction,
    stopGeneration,
    readCodeFromPageEditor,
    insertWorkspaceCodeToPage,
    refreshExecutionOutput,
  };
}
