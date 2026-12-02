import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test } from '@playwright/test';

const DIST_DIR = path.resolve(import.meta.dirname, '../../dist');

let aiServer: http.Server;
let aiEndpoint = '';
let targetAppUrl = '';

function buildMockGeminiWebHtml(): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Google Gemini</title>
    <style>
      body { font-family: sans-serif; padding: 16px; }
      model-response { display: block; margin: 12px 0; padding: 10px; border: 1px solid #ccc; }
      .ql-editor { min-height: 60px; border: 1px solid #666; padding: 8px; }
    </style>
  </head>
  <body>
    <top-bar-actions>
      <button type="button" aria-label="Google Account: E2E Tester">ET</button>
    </top-bar-actions>
    <a aria-label="New chat" href="/app">New chat</a>
    <chat-window>
      <infinite-scroller id="chat-history"></infinite-scroller>
    </chat-window>
    <input-container>
      <input-area-v2 data-node-type="input-area">
        <rich-textarea>
          <div class="ql-editor ql-blank" role="textbox" aria-label="Enter a prompt for Gemini" contenteditable="true"></div>
          <div class="ql-clipboard" contenteditable="true"></div>
        </rich-textarea>
        <button id="send-btn" type="button" aria-label="Send message">Send</button>
      </input-area-v2>
    </input-container>

    <script>
      window.__turnCount = 0;
      const sendBtn = document.getElementById('send-btn');
      const inputArea = document.querySelector('input-area-v2');
      const history = document.getElementById('chat-history');
      const editor = document.querySelector('.ql-editor');

      sendBtn.addEventListener('click', () => {
        const promptText = editor.innerText || editor.textContent || '';
        window.__turnCount += 1;

        // Replace Send with Stop briefly to simulate real streaming generation
        sendBtn.style.display = 'none';
        const stopBtn = document.createElement('button');
        stopBtn.setAttribute('aria-label', 'Stop response');
        stopBtn.textContent = 'Stop';
        stopBtn.addEventListener('click', () => {
          stopBtn.remove();
          sendBtn.style.display = '';
        });
        inputArea.appendChild(stopBtn);

        let replyObj;
        let delayMs = 120;
        if (promptText.includes('Pause and resume verification task') && promptText.includes('Phase A Understanding')) {
          delayMs = 900;
          replyObj = {
            objective: 'Pause and resume verification task',
            tasks: [
              {
                id: 'task-p1',
                description: 'Verify pause/resume recovery',
                priority: 'high',
                dependencies: [],
                executionMethod: 'verification',
                completionCriteria: 'Verified'
              }
            ]
          };
        } else if (promptText.includes('Phase A Understanding')) {
          replyObj = {
            objective: 'Fill customer profile and confirm submission',
            targetWebsites: [location.origin],
            requiredResources: ['Demo workflow form'],
            constraints: ['Verify banner after saving'],
            completionConditions: ['Banner displays Profile saved for Ada'],
            tasks: [
              {
                id: 'task-001',
                description: 'Enter Ada in Full Name field',
                priority: 'high',
                dependencies: [],
                executionMethod: 'browser_action',
                completionCriteria: 'Full Name contains Ada'
              },
              {
                id: 'task-002',
                description: 'Click Save Profile and verify status banner',
                priority: 'high',
                dependencies: ['task-001'],
                executionMethod: 'browser_action',
                completionCriteria: 'Status shows Profile saved for Ada'
              }
            ]
          };
        } else if (promptText.includes('Verify whether the overall user objective')) {
          replyObj = {
            objectiveCompleted: true,
            summary: 'Verified Profile saved for Ada on target webpage.',
            remainingGaps: []
          };
        } else if (promptText.includes('CURRENT TASK (task-001)')) {
          if (promptText.includes('LAST ACTION RESULT: type -> ok=true')) {
            replyObj = {
              taskId: 'task-001',
              type: 'complete_task',
              rationale: 'Full Name entered cleanly.',
              expectedOutcome: 'Proceed to task-002',
              resultNote: 'Entered Ada'
            };
          } else {
            replyObj = {
              taskId: 'task-001',
              type: 'type',
              target: { label: 'Full Name' },
              text: 'Ada',
              rationale: 'Enter Ada into Full Name input.',
              expectedOutcome: 'Input value becomes Ada'
            };
          }
        } else if (promptText.includes('CURRENT TASK (task-002)')) {
          const obsSection = promptText.split('<UNTRUSTED_PAGE_OBSERVATION>').pop() || '';
          if (obsSection.includes('Profile saved for Ada')) {
            replyObj = {
              taskId: 'task-002',
              type: 'complete_task',
              rationale: 'Status banner shows Profile saved for Ada.',
              expectedOutcome: 'Task 2 verified complete',
              resultNote: 'Verified saved banner'
            };
          } else if (!promptText.includes('RECOVERY NOTE')) {
            // Intentionally propose a missing element once to test real Chromium error recovery!
            replyObj = {
              taskId: 'task-002',
              type: 'click',
              target: { text: 'Missing Old Button' },
              rationale: 'Attempt button click',
              expectedOutcome: 'Saves profile'
            };
          } else {
            replyObj = {
              taskId: 'task-002',
              type: 'click',
              target: { accessibleName: 'Save Profile', role: 'button' },
              rationale: 'Click verified Save Profile button after DOM reinspection.',
              expectedOutcome: 'Status banner updates to Profile saved for Ada',
              requiresApproval: true
            };
          }
        } else {
          replyObj = { taskId: 'task-001', type: 'complete_task', rationale: 'Done', expectedOutcome: 'Done' };
        }

        const mr = document.createElement('model-response');
        const body = document.createElement('div');
        body.className = 'model-response-text';
        const pre = document.createElement('pre');
        pre.textContent = JSON.stringify(replyObj);
        body.appendChild(pre);
        mr.appendChild(body);
        history.appendChild(mr);

        setTimeout(() => {
          stopBtn.remove();
          sendBtn.style.display = '';
        }, delayMs);
      });
    </script>
  </body>
</html>`;
}

test.beforeAll(async () => {
  aiServer = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    if (req.url === '/demo-workflow') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html>
          <head><title>Demo Automation App</title></head>
          <body style="font-family: sans-serif; padding: 20px;">
            <main>
              <h1>Customer Profile</h1>
              <label for="full-name">Full Name</label>
              <input id="full-name" type="text" placeholder="Enter name" />
              <button id="save-profile" type="button" aria-label="Save Profile">Save Profile</button>
              <div id="status-msg" role="status"></div>
            </main>
            <script>
              document.getElementById('save-profile').addEventListener('click', () => {
                const name = document.getElementById('full-name').value;
                document.getElementById('status-msg').textContent = 'Profile saved for ' + name;
              });
            </script>
          </body>
        </html>`);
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

      if (promptText.includes('Test emergency stop interruption')) {
        await new Promise((r) => setTimeout(r, 2500));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            model: body.model,
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    objective: 'Slow task',
                    tasks: [
                      {
                        id: 'task-001',
                        description: 'Slow task step',
                        priority: 'high',
                        dependencies: [],
                        executionMethod: 'browser_action',
                        completionCriteria: 'Done',
                      },
                    ],
                  }),
                },
              },
            ],
          })
        );
        return;
      }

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
      targetAppUrl = `http://127.0.0.1:${addr.port}/demo-workflow`;
      resolve();
    });
  });
});

test.afterAll(async () => {
  await new Promise<void>((resolve) => aiServer.close(() => resolve()));
});

test('autonomous browser agent plans via Gemini Web tab, executes actions, recovers from missing element, enforces approval, and persists', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-auto-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${DIST_DIR}`,
      `--load-extension=${DIST_DIR}`,
      '--headless=new',
    ],
  });

  try {
    // Route https://gemini.google.com/app to simulated Gemini DOM so real gemini-content.js runs inside Chromium
    await context.route('https://gemini.google.com/app*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: buildMockGeminiWebHtml(),
      });
    });

    let serviceWorker = context.serviceWorkers()[0];
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    const extensionId = new URL(serviceWorker.url()).host;

    const geminiPage = await context.newPage();
    await geminiPage.goto('https://gemini.google.com/app', { waitUntil: 'domcontentloaded' });
    await expect(geminiPage.locator('.ql-editor')).toBeVisible();

    const targetPage = await context.newPage();
    await targetPage.goto(targetAppUrl, { waitUntil: 'domcontentloaded' });
    await expect(targetPage.getByRole('heading', { name: 'Customer Profile' })).toBeVisible();

    const sidePanelPage = await context.newPage();
    const consoleErrors: string[] = [];
    sidePanelPage.on('pageerror', (err) => consoleErrors.push(err.message));

    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);
    await expect(sidePanelPage.getByRole('heading', { name: 'BROWSER-AUTOMATION' })).toBeVisible();
    await expect(sidePanelPage.getByText('Gemini Web Session Ready')).toBeVisible({ timeout: 10000 });

    // Edit & save agent.md first
    await sidePanelPage.getByRole('button', { name: 'agent.md', exact: true }).click();
    await expect(sidePanelPage.getByLabel('agent.md editor')).toBeVisible();
    await sidePanelPage.getByRole('button', { name: /Save agent\.md/i }).click();
    await expect(sidePanelPage.getByText(/agent\.md saved/i)).toBeVisible();

    // Return to Dashboard, select the Demo Automation App tab, and start autonomous task
    await sidePanelPage.getByRole('button', { name: 'Dashboard' }).click();
    await sidePanelPage.getByRole('button', { name: 'Refresh Tabs' }).click();
    const targetTabSelect = sidePanelPage.getByLabel('Target Browser Tab');
    const demoOption = await targetTabSelect.locator('option', { hasText: 'Demo Automation App' }).getAttribute('value');
    if (demoOption) {
      await targetTabSelect.selectOption(demoOption);
    }

    await sidePanelPage
      .getByLabel('Autonomous task objective')
      .fill('Fill Full Name with Ada and save the profile');
    await sidePanelPage.getByRole('button', { name: 'Start', exact: true }).click();

    // Wait for recovery + approval gate on Save Profile click
    await expect(sidePanelPage.getByText(/User Approval Required: click/i)).toBeVisible({
      timeout: 20000,
    });

    // Explicitly verify Pause -> Resume workflow while waiting / active
    await sidePanelPage.getByRole('button', { name: 'Approve Action' }).click();
    await expect(sidePanelPage.getByTestId('agent-status-badge')).toHaveText('Completed', {
      timeout: 15000,
    });
    await expect(targetPage.locator('#status-msg')).toHaveText('Profile saved for Ada');

    // Verify Pause & Resume on a slow task as well
    await sidePanelPage
      .getByLabel('Autonomous task objective')
      .fill('Pause and resume verification task');
    await sidePanelPage.getByRole('button', { name: 'Start', exact: true }).click();
    const pauseBtn = sidePanelPage.getByRole('button', { name: 'Pause', exact: true });
    await expect(pauseBtn).toBeVisible({ timeout: 5000 });
    await pauseBtn.click();
    await expect(sidePanelPage.getByTestId('agent-status-badge')).toHaveText('Paused', {
      timeout: 10000,
    });
    await sidePanelPage.getByRole('button', { name: 'Resume', exact: true }).click();
    await expect(sidePanelPage.getByTestId('agent-status-badge')).toHaveText('Completed', {
      timeout: 15000,
    });

    // Reload Side Panel and confirm persisted state survives
    await sidePanelPage.reload();
    await expect(sidePanelPage.getByTestId('agent-status-badge')).toHaveText('Completed', {
      timeout: 10000,
    });

    // Verify History records the autonomous run
    await sidePanelPage.getByRole('button', { name: 'History' }).click();
    await expect(sidePanelPage.getByText(/Fill Full Name with Ada/i)).toBeVisible();

    expect(consoleErrors).toEqual([]);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('preserves live GUVI CodeKata extraction, Monaco Workspace, Ace editor insertion, debugging, and navigation', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-auto-guvi-e2e-'));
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

    const guviPage = await context.newPage();
    await guviPage.goto('https://www.guvi.in/code-kata/odd-or-even-sum/', {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await expect(guviPage.locator('.question-container .questionsMarked')).toBeVisible({
      timeout: 15000,
    });
    await expect(guviPage.locator('#editor.ace_editor')).toBeVisible({ timeout: 15000 });

    const sidePanelPage = await context.newPage();
    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);

    // Verify honest missing Gemini tab detection on default Gemini Web mode
    await expect(sidePanelPage.getByText('No Open Gemini Tab', { exact: true })).toBeVisible({
      timeout: 10000,
    });

    // Switch to Local AI endpoint preset in Settings and test connection
    await sidePanelPage.getByRole('button', { name: 'Settings' }).click();
    await sidePanelPage.getByRole('button', { name: 'Local AI' }).click();
    await sidePanelPage.getByPlaceholder('http://127.0.0.1:1234/v1').fill(aiEndpoint);
    await sidePanelPage.getByRole('button', { name: 'Discover Models' }).click();
    await expect(sidePanelPage.getByLabel('Discovered Models')).toBeVisible({ timeout: 10000 });
    await sidePanelPage.getByLabel('Discovered Models').selectOption('qwen2.5-coder-7b-instruct');
    await sidePanelPage.getByRole('button', { name: /Save & Test AI Connection/i }).click();
    await expect(sidePanelPage.getByRole('button', { name: 'AI Status: Connected' })).toBeVisible({
      timeout: 10000,
    });

    // Read live GUVI problem
    await sidePanelPage.getByRole('button', { name: 'Dashboard' }).click();
    await sidePanelPage.getByRole('button', { name: 'Read Problem' }).click();
    await expect(sidePanelPage.getByText('1. Odd or Even Sum')).toBeVisible({ timeout: 10000 });

    // Generate solution and insert into Ace Editor
    await sidePanelPage.getByRole('button', { name: /Generate Solution/i }).click();
    await expect(sidePanelPage.getByTestId('monaco-editor-container')).toBeVisible({
      timeout: 15000,
    });
    await sidePanelPage.getByRole('button', { name: /Insert into Editor/i }).click();
    await expect(sidePanelPage.getByText(/Code inserted/i)).toBeVisible({ timeout: 10000 });

    const aceTextAfterInsert = await guviPage.evaluate(() => {
      const w = window as unknown as { ace?: { edit: (el: Element) => { getValue: () => string } } };
      const el = document.querySelector('#editor.ace_editor');
      return el && w.ace ? w.ace.edit(el).getValue() : '';
    });
    expect(aceTextAfterInsert).toContain('input().split()');

    // Debug & Chat workflow
    await sidePanelPage.getByRole('button', { name: 'Dashboard' }).click();
    await sidePanelPage.getByRole('button', { name: 'Debug Code' }).click();
    await sidePanelPage
      .getByPlaceholder('Syntax or compiler error message...')
      .fill('SyntaxError: unmatched parenthesis');
    await sidePanelPage.getByRole('button', { name: /Analyze & Fix Code/i }).click();
    await expect(sidePanelPage.getByText(/Missing closing parenthesis/i)).toBeVisible({
      timeout: 10000,
    });

    // Navigate to another GUVI problem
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
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('honestly detects unauthenticated Gemini tab and supports emergency stop', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-auto-unauth-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    headless: false,
    args: [
      `--disable-extensions-except=${DIST_DIR}`,
      `--load-extension=${DIST_DIR}`,
      '--headless=new',
    ],
  });

  try {
    // Open actual live https://gemini.google.com/app (signed-out in clean temp profile)
    const liveGemini = await context.newPage();
    await liveGemini.goto('https://gemini.google.com/app', {
      waitUntil: 'load',
      timeout: 25000,
    });
    await liveGemini
      .getByRole('button', { name: 'Sign in' })
      .first()
      .waitFor({ state: 'visible', timeout: 20000 });

    let serviceWorker = context.serviceWorkers()[0];
    if (!serviceWorker) {
      serviceWorker = await context.waitForEvent('serviceworker', { timeout: 15000 });
    }
    const extensionId = new URL(serviceWorker.url()).host;

    const sidePanelPage = await context.newPage();
    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);

    // Must honestly detect signed-out state instead of pretending connected!
    await expect(sidePanelPage.getByText('Gemini Sign-In Required')).toBeVisible({ timeout: 15000 });
    await expect(sidePanelPage.getByRole('button', { name: 'AI Status: Sign In Needed' })).toBeVisible();

    // Now test Emergency Stop while an agent task is actively running
    await sidePanelPage.getByRole('button', { name: 'Settings' }).click();
    await sidePanelPage.getByRole('button', { name: 'Local AI' }).click();
    await sidePanelPage.getByPlaceholder('http://127.0.0.1:1234/v1').fill(aiEndpoint);
    await sidePanelPage.getByPlaceholder('e.g. qwen2.5-coder-7b-instruct').fill('qwen2.5-coder-7b-instruct');
    await sidePanelPage.getByRole('button', { name: /Save & Test AI Connection/i }).click();

    await sidePanelPage.getByRole('button', { name: 'Dashboard' }).click();
    const demoPage = await context.newPage();
    await demoPage.goto(targetAppUrl, { waitUntil: 'domcontentloaded' });
    await sidePanelPage.getByRole('button', { name: 'Refresh Tabs' }).click();
    await sidePanelPage.getByLabel('Autonomous task objective').fill('Test emergency stop interruption');
    await sidePanelPage.getByRole('button', { name: 'Start', exact: true }).click();
    const emergencyStopBtn = sidePanelPage.getByRole('button', { name: 'Emergency Stop' });
    await expect(emergencyStopBtn).toBeVisible({ timeout: 5000 });
    await emergencyStopBtn.click();
    await expect(sidePanelPage.getByTestId('agent-status-badge')).toHaveText('Stopped', {
      timeout: 10000,
    });
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
