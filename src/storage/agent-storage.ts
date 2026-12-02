import { DEFAULT_AGENT_MD, parseAgentMarkdown } from '@/agent/agent-md-parser';
import {
  MAX_AGENT_ACTIVITY_LOGS,
  MAX_STORED_AGENT_RUNS,
  STORAGE_KEYS,
} from '@/shared/constants';
import { CodePilotError } from '@/shared/errors';
import { redactSensitiveText } from '@/shared/security';
import type { ActivityLogEntry, AutonomousSessionState } from '@/shared/types';

export async function loadAgentMarkdown(): Promise<string> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.AGENT_MD);
    const stored = result[STORAGE_KEYS.AGENT_MD];
    if (typeof stored === 'string' && stored.trim().length > 0) {
      return stored;
    }
    return DEFAULT_AGENT_MD;
  } catch (err) {
    throw new CodePilotError('STORAGE', 'AGENT_MD_LOAD_FAILED', 'Failed to load agent.md from local storage.', {
      cause: err,
    });
  }
}

export async function saveAgentMarkdown(markdown: string): Promise<{
  markdown: string;
  parsed: ReturnType<typeof parseAgentMarkdown>;
}> {
  const clean = markdown.trim() ? markdown : DEFAULT_AGENT_MD;
  const parsed = parseAgentMarkdown(clean);
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.AGENT_MD]: clean });
    return { markdown: clean, parsed };
  } catch (err) {
    throw new CodePilotError('STORAGE', 'AGENT_MD_SAVE_FAILED', 'Failed to save agent.md to local storage.', {
      cause: err,
    });
  }
}

export async function loadAutonomousState(): Promise<AutonomousSessionState | null> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.AGENT_EXECUTION_STATE);
    const state = result[STORAGE_KEYS.AGENT_EXECUTION_STATE];
    if (state && typeof state === 'object' && typeof (state as AutonomousSessionState).sessionId === 'string') {
      return state as AutonomousSessionState;
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveAutonomousState(state: AutonomousSessionState): Promise<void> {
  const bounded: AutonomousSessionState = {
    ...state,
    activityLog: state.activityLog.slice(-MAX_AGENT_ACTIVITY_LOGS),
    actionHistory: state.actionHistory.slice(-100),
    updatedAt: Date.now(),
  };
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.AGENT_EXECUTION_STATE]: bounded });
  } catch (err) {
    throw new CodePilotError(
      'STORAGE',
      'AGENT_STATE_SAVE_FAILED',
      'Failed to persist autonomous execution state.',
      { details: err instanceof Error ? err.message : String(err), cause: err }
    );
  }
}

export async function clearAutonomousState(): Promise<void> {
  try {
    await chrome.storage.local.remove(STORAGE_KEYS.AGENT_EXECUTION_STATE);
  } catch {
    // Ignore cleanup errors
  }
}

export async function loadAutonomousHistory(): Promise<AutonomousSessionState[]> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.AGENT_EXECUTION_HISTORY);
    const list = result[STORAGE_KEYS.AGENT_EXECUTION_HISTORY];
    if (!Array.isArray(list)) return [];
    return list as AutonomousSessionState[];
  } catch {
    return [];
  }
}

export async function archiveAutonomousSession(state: AutonomousSessionState): Promise<void> {
  try {
    const existing = await loadAutonomousHistory();
    const filtered = existing.filter((item) => item.sessionId !== state.sessionId);
    const archived: AutonomousSessionState = {
      ...state,
      // Trim heavy snapshots when archiving past runs
      lastObservation: null,
      activityLog: state.activityLog.slice(-60),
    };
    const next = [archived, ...filtered].slice(0, MAX_STORED_AGENT_RUNS);
    await chrome.storage.local.set({ [STORAGE_KEYS.AGENT_EXECUTION_HISTORY]: next });
  } catch {
    // Best-effort history archive
  }
}

export async function appendLocalAgentLog(entry: ActivityLogEntry): Promise<void> {
  try {
    const safeEntry: ActivityLogEntry = {
      ...entry,
      title: redactSensitiveText(entry.title),
      detail: entry.detail ? redactSensitiveText(entry.detail) : undefined,
    };
    const result = await chrome.storage.local.get(STORAGE_KEYS.AGENT_LOGS);
    const existing = Array.isArray(result[STORAGE_KEYS.AGENT_LOGS])
      ? (result[STORAGE_KEYS.AGENT_LOGS] as ActivityLogEntry[])
      : [];
    const next = [...existing, safeEntry].slice(-MAX_AGENT_ACTIVITY_LOGS);
    await chrome.storage.local.set({ [STORAGE_KEYS.AGENT_LOGS]: next });
  } catch {
    // Best-effort logging
  }
}

export async function loadLocalAgentLogs(): Promise<ActivityLogEntry[]> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.AGENT_LOGS);
    return Array.isArray(result[STORAGE_KEYS.AGENT_LOGS])
      ? (result[STORAGE_KEYS.AGENT_LOGS] as ActivityLogEntry[])
      : [];
  } catch {
    return [];
  }
}

export async function clearLocalAgentLogs(): Promise<void> {
  try {
    await chrome.storage.local.remove([STORAGE_KEYS.AGENT_LOGS, STORAGE_KEYS.AGENT_EXECUTION_HISTORY]);
  } catch {
    // Ignore
  }
}
