import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test } from '@playwright/test';

const DIST_DIR = path.resolve(import.meta.dirname, '../../dist');

let aiServer: http.Server;
let aiEndpoint = '';

test.beforeAll(async () => {
  aiServer = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/v1/models' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          data: [
            { id: 'qwen2.5-coder-7b-instruct', owned_by: 'lm-studio' },
            { id: 'qwen3.5-9b', owned_by: 'lm-studio' },
          ],
        })
      );
      return;
    }

    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
        model?: string;
        stream?: boolean;
        messages?: Array<{ role: string; content: string }>;
      };
      const promptText = (body.messages ?? []).map((m) => m.content).join('\n');

      let jsonPayload: Record<string, unknown>;
      if (promptText.includes('"correctedCode"')) {
        jsonPayload = {
          errorType: 'syntax',
          errorExplanation: 'Missing closing parenthesis in print statement.',
          rootCause: 'Unmatched "(" on print call.',
          correctedCode:
            'n, m = map(int, input().split())\nprint("odd" if (n + m) % 2 else "even")',
          changesExplanation: ['Closed parenthesis and formatted output.'],
        };
      } else if (promptText.includes('"algorithmWalkthrough"')) {
        jsonPayload = {
          summary: 'Reads two integers and checks whether their sum is odd or even.',
          algorithmWalkthrough: ['Parse N and M from stdin', 'Evaluate (N + M) % 2'],
          importantVariables: [
            { name: 'n', purpose: 'First integer input' },
            { name: 'm', purpose: 'Second integer input' },
          ],
          functions: [],
          timeComplexity: 'O(1)',
          spaceComplexity: 'O(1)',
        };
      } else if (promptText.includes('"approach"')) {
        jsonPayload = {
          language: 'Python',
          approach: 'Compute parity of (N + M) in O(1) time.',
          code: 'n, m = map(int, input().split())\nprint("odd" if (n + m) % 2 else "even")',
          timeComplexity: 'O(1)',
          spaceComplexity: 'O(1)',
          edgeCases: ['Both integers equal zero', 'Negative values'],
          notes: ['Uses single-line split input'],
        };
      } else {
        const content = 'Parity check runs in O(1) time and O(1) space.';
        if (body.stream) {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(
            `data: ${JSON.stringify({
              model: body.model,
              choices: [{ delta: { content }, finish_reason: 'stop' }],
            })}\n\n`
          );
          res.write('data: [DONE]\n\n');
          res.end();
        } else {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              model: body.model,
              choices: [{ message: { content }, finish_reason: 'stop' }],
            })
          );
        }
        return;
      }

      const content = JSON.stringify(jsonPayload);
      if (body.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        const mid = Math.floor(content.length / 2);
        res.write(
          `data: ${JSON.stringify({
            model: body.model,
            choices: [{ delta: { content: content.slice(0, mid) } }],
          })}\n\n`
        );
        res.write(
          `data: ${JSON.stringify({
            model: body.model,
            choices: [{ delta: { content: content.slice(mid) }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 20, completion_tokens: 30, total_tokens: 50 },
          })}\n\n`
        );
        res.write('data: [DONE]\n\n');
        res.end();
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: body.model,
            choices: [{ message: { content }, finish_reason: 'stop' }],
          })
        );
      }
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => {
    aiServer.listen(0, '127.0.0.1', () => {
      const addr = aiServer.address() as { port: number };
      aiEndpoint = `http://127.0.0.1:${addr.port}/v1`;
      resolve();
    });
  });
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => aiServer.close(() => resolve()));
});

test('loads unpacked MV3 extension in Chromium, tests AI, extracts live GUVI CodeKata, inserts into Ace editor, debugs, and navigates', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codepilot-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${DIST_DIR}`,
      `--load-extension=${DIST_DIR}`,
      '--headless=new',
    ],
  });

  try {
    // Wait for MV3 service worker to register
    let serviceWorker = context.serviceWorkers()[0];
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    const extensionId = new URL(serviceWorker.url()).host;
    expect(extensionId).toBeTruthy();

    // 1. Open live GUVI CodeKata practice problem (public practice page, no auth or assessment)
    const guviPage = await context.newPage();
    await guviPage.goto('https://www.guvi.in/code-kata/odd-or-even-sum/', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await expect(guviPage.locator('.question-container .questionsMarked')).toBeVisible({
      timeout: 15000,
    });
    await expect(guviPage.locator('#editor.ace_editor')).toBeVisible({ timeout: 15000 });

    // 2. Open extension Side Panel page and track any console/page errors
    const sidePanelPage = await context.newPage();
    const consoleErrors: string[] = [];
    sidePanelPage.on('pageerror', (err) => consoleErrors.push(err.message));
    sidePanelPage.on('console', (msg) => {
      if (msg.type() === 'error') {
        const text = msg.text();
        // Ignore expected initial disconnected probe before configuring test endpoint
        if (!text.includes('127.0.0.1:1234')) {
          consoleErrors.push(text);
        }
      }
    });

    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);
    await expect(sidePanelPage.getByText('CODEPILOT AI')).toBeVisible();

    // Verify disconnected state honestly reported when default port 1234 is not running
    // (or connected if user happens to have LM Studio running locally)
    await expect(
      sidePanelPage.getByRole('button', { name: /AI Status:/i })
    ).toBeVisible();

    // 3. Configure local OpenAI-compatible AI endpoint & verify model discovery + persistence
    await sidePanelPage.getByRole('button', { name: 'Settings' }).click();
    const endpointInput = sidePanelPage.getByPlaceholder('http://127.0.0.1:1234/v1');
    await endpointInput.fill(aiEndpoint);
    await sidePanelPage.getByRole('button', { name: 'Discover Models' }).click();
    await expect(sidePanelPage.getByLabel('Discovered Models')).toBeVisible({ timeout: 10000 });
    await sidePanelPage.getByLabel('Discovered Models').selectOption('qwen2.5-coder-7b-instruct');
    await sidePanelPage.getByRole('button', { name: /Save & Test AI Connection/i }).click();

    await expect(sidePanelPage.getByRole('button', { name: 'AI Status: Connected' })).toBeVisible({
      timeout: 10000,
    });

    // Reload Side Panel to verify settings & session persist across reload
    await sidePanelPage.reload();
    await expect(sidePanelPage.getByRole('button', { name: 'AI Status: Connected' })).toBeVisible({
      timeout: 10000,
    });

    // 4. Read live GUVI CodeKata problem & verify GUVI detection, language, and Ace editor
    await sidePanelPage.getByRole('button', { name: 'Dashboard' }).click();
    await sidePanelPage.getByRole('button', { name: 'Read Problem' }).click();

    await expect(sidePanelPage.getByText('GUVI CodeKata', { exact: true })).toBeVisible({ timeout: 10000 });
    await expect(sidePanelPage.getByText('1. Odd or Even Sum')).toBeVisible({ timeout: 10000 });
    await expect(sidePanelPage.getByText(/^ace$/)).toBeVisible({ timeout: 10000 });
    await expect(sidePanelPage.getByLabel('Target Programming Language')).toHaveValue('Python');

    // 5. Generate solution -> verify real Monaco Editor mounts in Side Panel Code Workspace
    await sidePanelPage.getByRole('button', { name: /Generate Solution/i }).click();
    await expect(sidePanelPage.getByTestId('monaco-editor-container')).toBeVisible({
      timeout: 15000,
    });
    await expect(sidePanelPage.locator('.monaco-editor')).toBeVisible({ timeout: 15000 });

    // 6. Explicitly click "Insert into Editor" and verify live GUVI Ace Editor updates!
    await sidePanelPage.getByRole('button', { name: /Insert into Editor/i }).click();
    await expect(sidePanelPage.getByText(/Code inserted/i)).toBeVisible({ timeout: 10000 });

    const aceTextAfterInsert = await guviPage.evaluate(() => {
      const w = window as unknown as { ace?: { edit: (el: Element) => { getValue: () => string } } };
      const el = document.querySelector('#editor.ace_editor');
      return el && w.ace ? w.ace.edit(el).getValue() : '';
    });
    expect(aceTextAfterInsert).toContain('input().split()');

    // 7. Test Explain & Chat workflow
    await sidePanelPage.getByRole('button', { name: 'Explain' }).click();
    await expect(sidePanelPage.getByText(/Reads two integers/i)).toBeVisible({ timeout: 10000 });

    await sidePanelPage.getByPlaceholder(/Ask CodePilot AI/i).fill('What is the complexity?');
    await sidePanelPage.getByRole('button', { name: 'Send message' }).click();
    await expect(sidePanelPage.getByText(/O\(1\) time and O\(1\) space/i)).toBeVisible({
      timeout: 10000,
    });

    // 8. Test Debug workflow from Dashboard
    await sidePanelPage.getByRole('button', { name: 'Dashboard' }).click();
    await sidePanelPage.getByRole('button', { name: 'Debug Code' }).click();
    await sidePanelPage
      .getByPlaceholder('Syntax or compiler error message...')
      .fill('SyntaxError: unmatched parenthesis');
    await sidePanelPage.getByRole('button', { name: /Analyze & Fix Code/i }).click();
    await expect(sidePanelPage.getByText(/Missing closing parenthesis/i)).toBeVisible({
      timeout: 10000,
    });

    // 9. Navigate live GUVI tab to another problem and verify extension updates without breaking
    await guviPage.goto('https://www.guvi.in/code-kata/palindrome-check/', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await expect(guviPage.locator('.question-container .questionsMarked')).toBeVisible({
      timeout: 15000,
    });
    await sidePanelPage.getByRole('button', { name: 'Dashboard' }).click();
    await sidePanelPage.getByRole('button', { name: 'Read Problem' }).click();
    await expect(sidePanelPage.getByText('5. Palindrome Check')).toBeVisible({ timeout: 10000 });

    // Assert zero runtime/CSP errors inside extension page
    expect(consoleErrors).toEqual([]);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('handles disconnected local AI server honestly and preserves history/settings controls', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codepilot-e2e-offline-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${DIST_DIR}`,
      `--load-extension=${DIST_DIR}`,
      '--headless=new',
    ],
  });

  try {
    let serviceWorker = context.serviceWorkers()[0];
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    const extensionId = new URL(serviceWorker.url()).host;

    const sidePanelPage = await context.newPage();
    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);

    // Configure an unreachable local port so test is independent of host LM Studio state
    await sidePanelPage.getByRole('button', { name: 'Settings' }).click();
    await sidePanelPage.getByPlaceholder('http://127.0.0.1:1234/v1').fill('http://127.0.0.1:59998/v1');
    await sidePanelPage.getByPlaceholder('e.g. qwen2.5-coder-7b-instruct').fill('qwen2.5-coder-7b-instruct');
    await sidePanelPage.getByRole('button', { name: /Save & Test AI Connection/i }).click();

    await expect(sidePanelPage.getByRole('button', { name: 'AI Status: Disconnected' })).toBeVisible({
      timeout: 10000,
    });

    // Trigger chat against offline server and verify user-friendly error banner
    await sidePanelPage.getByRole('button', { name: 'Chat' }).click();
    await sidePanelPage.getByPlaceholder(/Ask CodePilot AI/i).fill('Test offline behavior');
    await sidePanelPage.getByRole('button', { name: 'Send message' }).click();
    await expect(sidePanelPage.getByRole('alert')).toContainText(/LM Studio|unreachable/i, {
      timeout: 10000,
    });

    // Verify all 5 languages are selectable in Workspace
    await sidePanelPage.getByRole('button', { name: 'Code' }).click();
    const langSelect = sidePanelPage.getByLabel('Workspace Language');
    for (const lang of ['C', 'C++', 'Java', 'Python', 'JavaScript']) {
      await langSelect.selectOption(lang);
      await expect(langSelect).toHaveValue(lang);
    }

    // Verify History & Clear History control
    await sidePanelPage.getByRole('button', { name: 'History' }).click();
    await expect(sidePanelPage.getByText(/Conversation Sessions/i)).toBeVisible();
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
