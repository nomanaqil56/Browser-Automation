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
      { id: 202, url: 'https://www.guvi.in/code-kata/odd-or-even-sum/', title: 'GUVI' } as chrome.tabs.Tab,
    ]);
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
});
