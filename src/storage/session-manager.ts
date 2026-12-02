import { MAX_MESSAGES_PER_SESSION, MAX_STORED_SESSIONS, STORAGE_KEYS } from '@/shared/constants';
import { CodePilotError } from '@/shared/errors';
import type {
  ChatMessage,
  ConversationSession,
  ExtractedProblem,
  PageContextSnapshot,
  SupportedLanguage,
} from '@/shared/types';

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

async function saveSessions(sessions: ConversationSession[]): Promise<void> {
  const trimmed = [...sessions]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_STORED_SESSIONS);
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.SESSIONS]: trimmed });
  } catch (err) {
    throw new CodePilotError('STORAGE', 'SESSION_SAVE_FAILED', 'Failed to persist conversation sessions.', {
      details: err instanceof Error ? err.message : String(err),
      cause: err,
    });
  }
}

export async function loadSessions(): Promise<ConversationSession[]> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.SESSIONS);
    const list = result[STORAGE_KEYS.SESSIONS];
    if (!Array.isArray(list)) return [];
    return (list as ConversationSession[]).sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (err) {
    throw new CodePilotError('STORAGE', 'SESSION_LOAD_FAILED', 'Failed to load conversation sessions.', {
      cause: err,
    });
  }
}

export async function getActiveSessionId(): Promise<string | null> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.ACTIVE_SESSION_ID);
    const id = result[STORAGE_KEYS.ACTIVE_SESSION_ID];
    return typeof id === 'string' && id.trim() ? id : null;
  } catch {
    return null;
  }
}

export async function setActiveSessionId(sessionId: string): Promise<void> {
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_SESSION_ID]: sessionId });
  } catch (err) {
    throw new CodePilotError('STORAGE', 'SESSION_SAVE_FAILED', 'Failed to update active session.', {
      cause: err,
    });
  }
}

export async function createSession(options?: {
  problem?: ExtractedProblem | null;
  language?: SupportedLanguage;
  title?: string;
}): Promise<ConversationSession> {
  const now = Date.now();
  const session: ConversationSession = {
    id: makeId('session'),
    title: options?.title?.trim() || options?.problem?.title?.trim() || 'New Coding Session',
    problemId: options?.problem?.id ?? null,
    problem: options?.problem ?? null,
    selectedLanguage: options?.language ?? options?.problem?.detectedLanguage ?? 'Python',
    messages: [],
    workspaceCode: '',
    createdAt: now,
    updatedAt: now,
  };
  const existing = await loadSessions();
  await saveSessions([session, ...existing]);
  await setActiveSessionId(session.id);
  return session;
}

export async function getOrCreateSessionForProblem(
  problem: ExtractedProblem,
  language: SupportedLanguage
): Promise<ConversationSession> {
  const sessions = await loadSessions();
  const normalizedUrl = problem.sourceUrl.split('#')[0];
  const existing = sessions.find(
    (s) =>
      (s.problemId && s.problemId === problem.id) ||
      (normalizedUrl && s.problem?.sourceUrl?.split('#')[0] === normalizedUrl)
  );
  if (existing) {
    const updated: ConversationSession = {
      ...existing,
      title: problem.title || existing.title,
      problem,
      problemId: problem.id,
      selectedLanguage: language,
      updatedAt: Date.now(),
    };
    const nextList = sessions.map((s) => (s.id === existing.id ? updated : s));
    await saveSessions(nextList);
    await setActiveSessionId(updated.id);
    return updated;
  }
  return createSession({ problem, language, title: problem.title });
}

export async function appendMessage(sessionId: string, message: ChatMessage): Promise<ConversationSession> {
  const sessions = await loadSessions();
  const target = sessions.find((s) => s.id === sessionId);
  if (!target) {
    throw new CodePilotError('STORAGE', 'SESSION_NOT_FOUND', `Session ${sessionId} was not found.`);
  }
  const dedupedMessages = target.messages.filter((m) => m.id !== message.id);
  const nextMessages = [...dedupedMessages, message].slice(-MAX_MESSAGES_PER_SESSION);
  const updated: ConversationSession = {
    ...target,
    messages: nextMessages,
    updatedAt: Date.now(),
  };
  await saveSessions(sessions.map((s) => (s.id === sessionId ? updated : s)));
  return updated;
}

export async function updateSessionMessage(
  sessionId: string,
  messageId: string,
  patch: Partial<ChatMessage>
): Promise<ConversationSession> {
  const sessions = await loadSessions();
  const target = sessions.find((s) => s.id === sessionId);
  if (!target) {
    throw new CodePilotError('STORAGE', 'SESSION_NOT_FOUND', `Session ${sessionId} was not found.`);
  }
  const nextMessages = target.messages.map((m) =>
    m.id === messageId ? { ...m, ...patch } : m
  );
  const updated: ConversationSession = {
    ...target,
    messages: nextMessages,
    updatedAt: Date.now(),
  };
  await saveSessions(sessions.map((s) => (s.id === sessionId ? updated : s)));
  return updated;
}

export async function updateWorkspaceCode(
  sessionId: string,
  code: string,
  language?: SupportedLanguage
): Promise<ConversationSession> {
  const sessions = await loadSessions();
  const target = sessions.find((s) => s.id === sessionId);
  if (!target) {
    throw new CodePilotError('STORAGE', 'SESSION_NOT_FOUND', `Session ${sessionId} was not found.`);
  }
  const updated: ConversationSession = {
    ...target,
    workspaceCode: code,
    selectedLanguage: language ?? target.selectedLanguage,
    updatedAt: Date.now(),
  };
  await saveSessions(sessions.map((s) => (s.id === sessionId ? updated : s)));
  return updated;
}

export async function updateSessionProblem(
  sessionId: string,
  problem: ExtractedProblem,
  language?: SupportedLanguage
): Promise<ConversationSession> {
  const sessions = await loadSessions();
  const target = sessions.find((s) => s.id === sessionId);
  if (!target) {
    throw new CodePilotError('STORAGE', 'SESSION_NOT_FOUND', `Session ${sessionId} was not found.`);
  }
  const updated: ConversationSession = {
    ...target,
    title: problem.title || target.title,
    problemId: problem.id,
    problem,
    selectedLanguage: language ?? target.selectedLanguage,
    updatedAt: Date.now(),
  };
  await saveSessions(sessions.map((s) => (s.id === sessionId ? updated : s)));
  return updated;
}

export async function deleteSession(sessionId: string): Promise<ConversationSession[]> {
  const sessions = await loadSessions();
  const filtered = sessions.filter((s) => s.id !== sessionId);
  await saveSessions(filtered);
  const activeId = await getActiveSessionId();
  if (activeId === sessionId) {
    const nextActive = filtered[0]?.id ?? '';
    await chrome.storage.local.set({ [STORAGE_KEYS.ACTIVE_SESSION_ID]: nextActive });
  }
  return filtered;
}

export async function clearAllSessions(): Promise<void> {
  try {
    await chrome.storage.local.remove([STORAGE_KEYS.SESSIONS, STORAGE_KEYS.ACTIVE_SESSION_ID]);
  } catch (err) {
    throw new CodePilotError('STORAGE', 'SESSION_CLEAR_FAILED', 'Failed to clear conversation history.', {
      cause: err,
    });
  }
}

export async function savePageContext(tabId: number, context: PageContextSnapshot): Promise<void> {
  const store = chrome.storage.session ?? chrome.storage.local;
  try {
    const existing = await store.get(STORAGE_KEYS.PAGE_CONTEXT_BY_TAB);
    const map = (existing[STORAGE_KEYS.PAGE_CONTEXT_BY_TAB] as Record<string, PageContextSnapshot> | undefined) ?? {};
    map[String(tabId)] = context;
    await store.set({ [STORAGE_KEYS.PAGE_CONTEXT_BY_TAB]: map });
  } catch {
    // Best-effort session cache; do not block primary flows
  }
}

export async function loadPageContext(tabId: number): Promise<PageContextSnapshot | null> {
  const store = chrome.storage.session ?? chrome.storage.local;
  try {
    const existing = await store.get(STORAGE_KEYS.PAGE_CONTEXT_BY_TAB);
    const map = (existing[STORAGE_KEYS.PAGE_CONTEXT_BY_TAB] as Record<string, PageContextSnapshot> | undefined) ?? {};
    return map[String(tabId)] ?? null;
  } catch {
    return null;
  }
}

export async function removePageContext(tabId: number): Promise<void> {
  const store = chrome.storage.session ?? chrome.storage.local;
  try {
    const existing = await store.get(STORAGE_KEYS.PAGE_CONTEXT_BY_TAB);
    const map = (existing[STORAGE_KEYS.PAGE_CONTEXT_BY_TAB] as Record<string, PageContextSnapshot> | undefined) ?? {};
    delete map[String(tabId)];
    await store.set({ [STORAGE_KEYS.PAGE_CONTEXT_BY_TAB]: map });
  } catch {
    // Ignore cleanup errors
  }
}
