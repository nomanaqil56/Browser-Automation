import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundMessageRouter } from '@/background/message-router';
import { createContentController } from '@/content/content-script';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import { saveSettings } from '@/storage/settings';

const fixtureHtml = fs.readFileSync(
  path.resolve(__dirname, '../fixtures/guvi-problem.html'),
  'utf-8'
);

let server: http.Server;
let endpointUrl = '';

beforeAll(async () => {
  server = http.createServer(async (req, res) => {
    if (req.url === '/v1/models') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'qwen2.5-coder-7b-instruct' }] }));
      return;
    }
    if (req.url === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'qwen2.5-coder-7b-instruct',
          choices: [
            {
              message: {
                content: JSON.stringify({
                  language: 'Python',
                  approach: 'Sum and check parity',
                  code: 'n, m = map(int, input().split())\nprint("odd" if (n + m) % 2 else "even")',
                  timeComplexity: 'O(1)',
                  spaceComplexity: 'O(1)',
                  edgeCases: [],
                  notes: [],
                }),
              },
            },
          ],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      endpointUrl = `http://127.0.0.1:${addr.port}/v1`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('Background <-> Content Script <-> Adapter Integration', () => {
  beforeEach(async () => {
    await chrome.storage.local.clear();
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.ai.mode = 'local';
    settings.ai.local.endpoint = endpointUrl;
    settings.ai.local.model = 'qwen2.5-coder-7b-instruct';
    settings.general.streamResponses = false;
    await saveSettings(settings);
  });

  it('routes READ_PROBLEM, DETECT_LANGUAGE, DETECT_EDITOR, and AI_REQUEST end-to-end', async () => {
    document.documentElement.innerHTML = fixtureHtml;
    Object.defineProperty(window, 'location', {
      value: new URL('https://www.guvi.in/code-kata/odd-or-even-sum/'),
      configurable: true,
    });
    const aceEl = document.querySelector('#editor') as HTMLElement;
    vi.spyOn(aceEl, 'getBoundingClientRect').mockReturnValue({
      width: 600,
      height: 300,
      top: 0,
      left: 0,
      right: 600,
      bottom: 300,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    const contentController = createContentController(
      document,
      'https://www.guvi.in/code-kata/odd-or-even-sum/'
    );
    const router = new BackgroundMessageRouter();

    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValue([
      { id: 101, url: 'https://www.guvi.in/code-kata/odd-or-even-sum/', title: 'GUVI', active: true } as chrome.tabs.Tab,
    ]);
    vi.mocked(
      chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
    ).mockResolvedValue(
      { id: 101, url: 'https://www.guvi.in/code-kata/odd-or-even-sum/', title: 'GUVI', active: true } as chrome.tabs.Tab
    );
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId, msg) => {
      return contentController.handleMessage(msg);
    });
    vi.mocked(
      chrome.scripting.executeScript as unknown as () => Promise<chrome.scripting.InjectionResult<unknown>[]>
    ).mockResolvedValue([]);

    const readRes = await router.handleMessage({ type: 'READ_PROBLEM' });
    expect(readRes.ok).toBe(true);
    const snapshot = readRes.data as {
      platform: string;
      detectedLanguage: string;
      problem: { title: string; examples: Array<{ input: string; output: string }> };
      editor: { kind: string; detected: boolean };
    };
    expect(snapshot.platform).toBe('guvi');
    expect(snapshot.detectedLanguage).toBe('Python');
    expect(snapshot.problem.title).toBe('1. Odd or Even Sum');
    expect(snapshot.editor.kind).toBe('ace');

    const execRes = await router.handleMessage({ type: 'GET_EXECUTION_OUTPUT' });
    expect(execRes.ok).toBe(true);
    expect((execRes.data as { status: string }).status).toBe('compile_error');

    const connRes = await router.handleMessage({ type: 'AI_TEST_CONNECTION' });
    expect(connRes.ok).toBe(true);
    expect((connRes.data as { state: string }).state).toBe('connected');

    const detectRes = await router.handleMessage({ type: 'AI_DETECT_PROVIDERS' });
    expect(detectRes.ok).toBe(true);
    const detected = detectRes.data as {
      localReady: boolean;
      localModels: Array<{ id: string }>;
      geminiReady: boolean;
    };
    expect(detected.localReady).toBe(true);
    expect(detected.localModels[0]?.id).toBe('qwen2.5-coder-7b-instruct');

    const solveRes = await router.handleMessage({
      type: 'AI_REQUEST',
      payload: {
        requestId: 'r1',
        task: 'solve',
        sessionId: 's1',
        problem: snapshot.problem,
        language: 'Python',
        stream: false,
      },
    });
    expect(solveRes.ok).toBe(true);
    expect((solveRes.data as { solution: { code: string } }).solution.code).toContain('input().split()');

    // Verify INSERT_CODE fails without explicit user confirmation
    const unconfirmed = await router.handleMessage({
      type: 'INSERT_CODE',
      payload: { code: 'print(1)', language: 'Python', userConfirmed: false },
    });
    expect(unconfirmed.ok).toBe(false);
    expect(unconfirmed.error?.code).toBe('USER_CONFIRMATION_REQUIRED');
  });
});
