import { MAX_RECENT_PROBLEMS, STORAGE_KEYS } from '@/shared/constants';
import { CodePilotError } from '@/shared/errors';
import type { ConversationSession, ExtractedProblem } from '@/shared/types';

function problemDedupeKey(problem: ExtractedProblem): string {
  if (problem.sourceUrl) {
    return `${problem.platform}::${problem.sourceUrl.split('#')[0]}`;
  }
  return `${problem.platform}::${problem.title.trim().toLowerCase()}`;
}

export async function loadRecentProblems(): Promise<ExtractedProblem[]> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.RECENT_PROBLEMS);
    const list = result[STORAGE_KEYS.RECENT_PROBLEMS];
    return Array.isArray(list) ? (list as ExtractedProblem[]) : [];
  } catch (err) {
    throw new CodePilotError('STORAGE', 'HISTORY_LOAD_FAILED', 'Failed to load recent problems.', {
      cause: err,
    });
  }
}

export async function recordProblem(problem: ExtractedProblem): Promise<ExtractedProblem[]> {
  const existing = await loadRecentProblems();
  const targetKey = problemDedupeKey(problem);
  const filtered = existing.filter(
    (item) => item.id !== problem.id && problemDedupeKey(item) !== targetKey
  );
  const next = [problem, ...filtered].slice(0, MAX_RECENT_PROBLEMS);
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.RECENT_PROBLEMS]: next });
    return next;
  } catch (err) {
    throw new CodePilotError('STORAGE', 'HISTORY_SAVE_FAILED', 'Failed to store problem history.', {
      cause: err,
    });
  }
}

export async function clearRecentProblems(): Promise<void> {
  try {
    await chrome.storage.local.remove(STORAGE_KEYS.RECENT_PROBLEMS);
  } catch (err) {
    throw new CodePilotError('STORAGE', 'HISTORY_CLEAR_FAILED', 'Failed to clear recent problems.', {
      cause: err,
    });
  }
}

export function exportSessionsToJson(sessions: ConversationSession[]): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      version: 1,
      sessions,
    },
    null,
    2
  );
}

export function exportSessionsToMarkdown(sessions: ConversationSession[]): string {
  const lines: string[] = ['# Browser-Automation Conversation History', ''];
  for (const session of sessions) {
    lines.push(`## ${session.title}`);
    lines.push(`- Language: ${session.selectedLanguage}`);
    lines.push(`- Updated: ${new Date(session.updatedAt).toISOString()}`);
    if (session.problem?.sourceUrl) {
      lines.push(`- Problem URL: ${session.problem.sourceUrl}`);
    }
    lines.push('');
    for (const msg of session.messages) {
      lines.push(`### ${msg.role.toUpperCase()} (${new Date(msg.timestamp).toLocaleTimeString()})`);
      lines.push(msg.content);
      lines.push('');
    }
    if (session.workspaceCode.trim()) {
      lines.push('### Workspace Code');
      lines.push(`\`\`\`${session.selectedLanguage.toLowerCase()}`);
      lines.push(session.workspaceCode);
      lines.push('```');
      lines.push('');
    }
    lines.push('---');
    lines.push('');
  }
  return lines.join('\n');
}
