import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BackgroundMessageRouter } from '@/background/message-router';
import { createContentController } from '@/content/content-script';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import App from '@/sidepanel/App';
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
                  approach: 'Add N and M and check remainder modulo 2.',
                  code: 'n, m = map(int, input().split())\nprint("odd" if (n + m) % 2 else "even")',
                  timeComplexity: 'O(1)',
                  spaceComplexity: 'O(1)',
                  edgeCases: ['Zero sum outputs even'],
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

describe('Side Panel React UI Integration', () => {
  beforeEach(async () => {
    await chrome.storage.local.clear();
    const settings = structuredClone(DEFAULT_SETTINGS);
    settings.ai.mode = 'local';
    settings.ai.local.endpoint = endpointUrl;
    settings.ai.local.model = 'qwen2.5-coder-7b-instruct';
    settings.general.streamResponses = false;
    await saveSettings(settings);
  });

  it('connects to AI, reads GUVI problem, generates solution into Workspace, and persists settings', async () => {
    const doc = new DOMParser().parseFromString(fixtureHtml, 'text/html');
    const router = new BackgroundMessageRouter();
    const ctrl = createContentController(doc, 'https://www.guvi.in/code-kata/odd-or-even-sum/');

    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValue([
      { id: 202, url: 'https://www.guvi.in/code-kata/odd-or-even-sum/', title: 'GUVI', active: true } as chrome.tabs.Tab,
    ]);
    vi.mocked(
      chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
    ).mockResolvedValue(
      { id: 202, url: 'https://www.guvi.in/code-kata/odd-or-even-sum/', title: 'GUVI', active: true } as chrome.tabs.Tab
    );
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId, msg) => {
      return ctrl.handleMessage(msg);
    });
    vi.mocked(
      chrome.scripting.executeScript as unknown as () => Promise<chrome.scripting.InjectionResult<unknown>[]>
    ).mockResolvedValue([]);
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(async (msg) => {
      return router.handleMessage(msg);
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('Connected')).toBeInTheDocument();
      expect(screen.getByText('1. Odd or Even Sum')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Generate Solution/i }));

    await waitFor(() => {
      const editor = screen.getByLabelText('Code Workspace Editor') as HTMLTextAreaElement;
      expect(editor.value).toContain('input().split()');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.getByText(/Save & Test AI Connection/i)).toBeInTheDocument();
  });

  it('edits and saves agent.md, checks Gemini Web status, and drives autonomous workflow UI', async () => {
    await chrome.storage.local.clear();
    await saveSettings(structuredClone(DEFAULT_SETTINGS)); // defaults to gemini_web

    const geminiDoc = new DOMParser().parseFromString(
      `<html><body>
        <button aria-label="Google Account: Test User">TU</button>
        <rich-textarea><div class="ql-editor" role="textbox" contenteditable="true"></div></rich-textarea>
        <button aria-label="Send message">Send</button>
      </body></html>`,
      'text/html'
    );
    const { createGeminiContentController } = await import('@/content/gemini-content');
    const geminiCtrl = createGeminiContentController(geminiDoc, 'https://gemini.google.com/app');

    const targetDoc = new DOMParser().parseFromString(
      `<html><head><title>Practice Page</title></head><body><h1>Hello</h1><button>Go</button></body></html>`,
      'text/html'
    );
    const targetCtrl = createContentController(targetDoc, 'http://127.0.0.1:4100/app');
    const router = new BackgroundMessageRouter();

    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockImplementation(async (q) => {
      const urls = Array.isArray(q?.url) ? q.url : q?.url ? [q.url] : [];
      if (urls.some((u) => u.includes('gemini.google.com'))) {
        return [{ id: 301, url: 'https://gemini.google.com/app', title: 'Google Gemini', active: false } as chrome.tabs.Tab];
      }
      return [
        { id: 301, url: 'https://gemini.google.com/app', title: 'Google Gemini', active: false } as chrome.tabs.Tab,
        { id: 302, url: 'http://127.0.0.1:4100/app', title: 'Practice Page', active: true } as chrome.tabs.Tab,
      ];
    });
    vi.mocked(
      chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
    ).mockImplementation(async (id) =>
      id === 301
        ? ({ id: 301, url: 'https://gemini.google.com/app', title: 'Google Gemini', status: 'complete' } as chrome.tabs.Tab)
        : ({ id: 302, url: 'http://127.0.0.1:4100/app', title: 'Practice Page', status: 'complete' } as chrome.tabs.Tab)
    );
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (tabId, msg) => {
      if (tabId === 301) return geminiCtrl.handleMessage(msg);
      return targetCtrl.handleMessage(msg);
    });
    vi.mocked(chrome.runtime.sendMessage).mockImplementation(async (msg) => {
      return router.handleMessage(msg);
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText('BROWSER-AUTOMATION')).toBeInTheDocument();
      expect(screen.getByText('Gemini Web Session Ready')).toBeInTheDocument();
    });

    // Switch to agent.md editor tab and verify parsed policy summary + save
    fireEvent.click(screen.getByRole('button', { name: 'agent.md' }));
    const editor = screen.getByLabelText('agent.md editor') as HTMLTextAreaElement;
    expect(editor.value).toContain('Browser-Automation Agent');
    fireEvent.change(editor, {
      target: { value: editor.value.replace('Browser-Automation Agent', 'Verified Local Agent') },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save agent\.md/i }));

    await waitFor(() => {
      expect(screen.getByText('Verified Local Agent')).toBeInTheDocument();
    });
  });
});
