import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import {
  clearRecentProblems,
  exportSessionsToJson,
  exportSessionsToMarkdown,
  loadRecentProblems,
  recordProblem,
} from '@/storage/history';
import {
  appendMessage,
  clearAllSessions,
  createSession,
  deleteSession,
  getOrCreateSessionForProblem,
  loadSessions,
  updateWorkspaceCode,
} from '@/storage/session-manager';
import {
  exportSettingsJson,
  importSettingsJson,
  loadSettings,
  saveSettings,
} from '@/storage/settings';

describe('Storage & Session Persistence', () => {
  beforeEach(async () => {
    await chrome.storage.local.clear();
  });

  it('saves, loads, sanitizes, and redacts API keys when exporting settings', async () => {
    const custom = structuredClone(DEFAULT_SETTINGS);
    custom.ai.mode = 'cloud';
    custom.ai.cloud.apiKey = 'sk-secret-key-12345';
    custom.ai.cloud.temperature = 99; // Should clamp to 2
    custom.general.defaultLanguage = 'Java';

    const saved = await saveSettings(custom);
    expect(saved.ai.cloud.temperature).toBe(2);

    const loaded = await loadSettings();
    expect(loaded.ai.mode).toBe('cloud');
    expect(loaded.ai.cloud.apiKey).toBe('sk-secret-key-12345');
    expect(loaded.general.defaultLanguage).toBe('Java');

    const exported = await exportSettingsJson();
    expect(exported).not.toContain('sk-secret-key-12345');
    expect(exported).toContain('[REDACTED]');

    // Importing redacted export preserves existing stored API key
    const reimported = await importSettingsJson(exported);
    expect(reimported.ai.cloud.apiKey).toBe('sk-secret-key-12345');
  });

  it('deduplicates recent problems by URL and exports session history cleanly', async () => {
    const baseProblem = {
      id: 'guvi-odd-even',
      sourceUrl: 'https://www.guvi.in/code-kata/odd-or-even-sum/',
      platform: 'GUVI CodeKata',
      title: '1. Odd or Even Sum',
      statement: 'Given 2 numbers N and M check odd or even.',
      inputFormat: 'Two ints',
      outputFormat: 'odd or even',
      constraints: [],
      examples: [],
      sampleTestCases: [],
      detectedLanguage: 'Python' as const,
      extractedAt: 1000,
      extractionWarnings: [],
    };

    await recordProblem(baseProblem);
    await recordProblem({ ...baseProblem, extractedAt: 2000 });

    const history = await loadRecentProblems();
    expect(history).toHaveLength(1);
    expect(history[0]?.extractedAt).toBe(2000);

    await clearRecentProblems();
    expect(await loadRecentProblems()).toHaveLength(0);
  });

  it('restores existing session for a problem, updates code, deletes, and exports markdown/JSON', async () => {
    const prob = {
      id: 'guvi-palindrome',
      sourceUrl: 'https://www.guvi.in/code-kata/palindrome-check/',
      platform: 'GUVI CodeKata',
      title: '5. Palindrome Check',
      statement: 'Check if string is palindrome.',
      inputFormat: '',
      outputFormat: '',
      constraints: [],
      examples: [],
      sampleTestCases: [],
      detectedLanguage: 'Python' as const,
      extractedAt: Date.now(),
      extractionWarnings: [],
    };

    const s1 = await getOrCreateSessionForProblem(prob, 'Python');
    await appendMessage(s1.id, {
      id: 'm1',
      role: 'user',
      content: 'Solve this',
      timestamp: Date.now(),
    });
    await updateWorkspaceCode(s1.id, 'print("yes")', 'Python');

    const s2 = await getOrCreateSessionForProblem(prob, 'Python');
    expect(s2.id).toBe(s1.id);
    expect(s2.messages).toHaveLength(1);
    expect(s2.workspaceCode).toBe('print("yes")');

    const extra = await createSession({ title: 'Extra Session', language: 'C++' });
    const all = await loadSessions();
    expect(all).toHaveLength(2);

    const md = exportSessionsToMarkdown(all);
    expect(md).toContain('5. Palindrome Check');
    expect(md).toContain('print("yes")');

    const json = exportSessionsToJson(all);
    expect(JSON.parse(json).sessions).toHaveLength(2);

    await deleteSession(extra.id);
    expect(await loadSessions()).toHaveLength(1);

    await clearAllSessions();
    expect(await loadSessions()).toHaveLength(0);
  });
});
