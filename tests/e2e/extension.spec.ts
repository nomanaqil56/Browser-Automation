import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, expect, test } from '@playwright/test';

const DIST_DIR = path.resolve(import.meta.dirname, '../../dist');

let aiServer: http.Server;
let aiEndpoint = '';
let targetAppUrl = '';
let complexAppUrl = '';
let docsSourceUrl = '';
let youtubeBaseUrl = '';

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

    if (req.url === '/subframe') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html>
          <body style="font-family: sans-serif; margin: 4px;">
            <button id="iframe-btn" type="button">Frame Ping</button>
            <script>
              document.getElementById('iframe-btn').addEventListener('click', () => {
                if (window.parent && window.parent.document) {
                  const el = window.parent.document.getElementById('iframe-result');
                  if (el) el.textContent = 'Frame OK';
                }
              });
            </script>
          </body>
        </html>`);
      return;
    }

    if (req.url === '/youtube') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html>
          <head><title>YouTube</title></head>
          <body style="font-family: sans-serif; padding: 16px;">
            <header>
              <h1>YouTube</h1>
              <form id="yt-search-form">
                <input id="yt-search-input" name="search_query" type="text" aria-label="Search" placeholder="Search" />
                <button id="yt-search-btn" type="button" aria-label="Search">Search</button>
              </form>
            </header>
            <script>
              document.getElementById('yt-search-btn').addEventListener('click', () => {
                const q = encodeURIComponent(document.getElementById('yt-search-input').value || '');
                location.href = '/youtube-results?search_query=' + q;
              });
            </script>
          </body>
        </html>`);
      return;
    }

    if (req.url?.startsWith('/youtube-results')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html>
          <head><title>Blender 3D modeling - YouTube</title></head>
          <body style="font-family: sans-serif; padding: 16px;">
            <main>
              <h1>Search results</h1>
              <article>
                <a id="video-title" href="/youtube-watch?v=blender3d" aria-label="Blender 3D Modeling for Complete Beginners">
                  Blender 3D Modeling for Complete Beginners
                </a>
              </article>
              <article>
                <a href="/youtube-watch?v=other">Unrelated Cooking Clip</a>
              </article>
            </main>
          </body>
        </html>`);
      return;
    }

    if (req.url?.startsWith('/youtube-watch')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html>
          <head><title>Blender 3D Modeling for Complete Beginners - YouTube</title></head>
          <body style="font-family: sans-serif; padding: 16px;">
            <main>
              <video id="player" width="480" height="270" muted playsinline style="background:#111;display:block;"></video>
              <h1 class="ytd-watch-metadata">Blender 3D Modeling for Complete Beginners</h1>
              <div style="margin-top:8px;">
                <button id="yt-play-toggle" type="button" class="ytp-play-button" aria-label="Pause (k)">Pause</button>
                <span id="yt-time">0:00</span>
              </div>
            </main>
            <script>
              (function () {
                const canvas = document.createElement('canvas');
                canvas.width = 320;
                canvas.height = 180;
                const ctx = canvas.getContext('2d');
                let frame = 0;
                setInterval(() => {
                  frame += 1;
                  ctx.fillStyle = '#18181b';
                  ctx.fillRect(0, 0, 320, 180);
                  ctx.fillStyle = '#fafafa';
                  ctx.font = '16px sans-serif';
                  ctx.fillText('Blender 3D frame #' + frame, 24, 90);
                }, 80);
                const video = document.getElementById('player');
                const btn = document.getElementById('yt-play-toggle');
                const timeEl = document.getElementById('yt-time');
                video.srcObject = canvas.captureStream(15);
                video.play().catch(() => {});
                setInterval(() => {
                  timeEl.textContent = video.currentTime.toFixed(1) + 's';
                  btn.setAttribute('aria-label', video.paused ? 'Play (k)' : 'Pause (k)');
                  btn.textContent = video.paused ? 'Play' : 'Pause';
                }, 100);
                btn.addEventListener('click', () => {
                  if (video.paused) video.play();
                  else video.pause();
                });
              })();
            </script>
          </body>
        </html>`);
      return;
    }

    if (req.url === '/docs-source') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html>
          <head><title>API Docs Source</title></head>
          <body style="font-family: sans-serif; padding: 16px;">
            <main>
              <h1>Reference Spec</h1>
              <p id="spec-latency">Spec Latency: 12ms</p>
            </main>
          </body>
        </html>`);
      return;
    }

    if (req.url === '/complex-app') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html>
        <html>
          <head><title>Complex DOM App</title></head>
          <body style="font-family: sans-serif; padding: 20px;">
            <main>
              <h1>Complex Workflow Portal</h1>
              <section>
                <h2>Starter Tier</h2>
                <button type="button" id="starter-continue">Continue</button>
              </section>
              <section>
                <h2>Pro Tier</h2>
                <button type="button" id="pro-continue">Continue</button>
              </section>
              <div id="tier-status"></div>

              <div id="shadow-host"></div>
              <div id="shadow-status"></div>

              <iframe src="/subframe" title="Embedded Frame" style="width: 260px; height: 60px; border: 1px solid #999; display: block; margin-top: 8px;"></iframe>
              <div id="iframe-result"></div>

              <div style="margin-top: 8px;">
                <button id="prio-btn" type="button" role="combobox" aria-label="Priority Level" aria-controls="prio-menu">Normal</button>
                <ul id="prio-menu" role="listbox" style="display:none; list-style:none; padding:4px; border:1px solid #666;">
                  <li role="option" id="prio-low">Low</li>
                  <li role="option" id="prio-high">High</li>
                </ul>
              </div>

              <div style="margin-top: 8px;">
                <label for="comp-summary">Comparison Result</label>
                <input id="comp-summary" type="text" />
              </div>
            </main>
            <script>
              document.getElementById('pro-continue').addEventListener('click', () => {
                document.getElementById('tier-status').textContent = 'Pro Selected';
              });
              const shadowRoot = document.getElementById('shadow-host').attachShadow({ mode: 'open' });
              const wrap = document.createElement('section');
              wrap.innerHTML = '<h3>Shadow Panel</h3><label for="shadow-input">Shadow Code</label><input id="shadow-input" type="text" /><button id="shadow-apply" type="button">Apply Shadow</button>';
              shadowRoot.appendChild(wrap);
              shadowRoot.getElementById('shadow-apply').addEventListener('click', () => {
                const v = shadowRoot.getElementById('shadow-input').value;
                document.getElementById('shadow-status').textContent = 'Shadow:' + v;
              });
              const prioBtn = document.getElementById('prio-btn');
              const prioMenu = document.getElementById('prio-menu');
              prioBtn.addEventListener('click', () => {
                prioMenu.style.display = prioMenu.style.display === 'none' ? 'block' : 'none';
              });
              document.getElementById('prio-high').addEventListener('click', () => {
                prioBtn.textContent = 'High';
                prioMenu.style.display = 'none';
              });
            </script>
          </body>
        </html>`);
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
            { id: 'qwen2.5-vl-7b-instruct', owned_by: 'lm-studio' },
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

      if (promptText.includes('search for a video about Blender 3D modeling')) {
        let replyObj: Record<string, unknown>;
        const obs = promptText.split('CURRENT MINIMAL OBSERVATION:').pop() || '';
        if (promptText.includes('Phase A Understanding')) {
          replyObj = {
            objective: 'Open a new tab, go to YouTube, search for a video about Blender 3D modeling, select a relevant video, and play it.',
            completionConditions: ['YouTube search submitted', 'Blender video selected', 'Playback advancing'],
            tasks: [
              { id: 'task-yt1', description: 'Open YouTube in a new tab', priority: 'high', dependencies: [], executionMethod: 'browser_action', completionCriteria: 'YouTube loaded' },
              { id: 'task-yt2', description: 'Search for Blender 3D modeling', priority: 'high', dependencies: ['task-yt1'], executionMethod: 'browser_action', completionCriteria: 'Search results shown' },
              { id: 'task-yt3', description: 'Select relevant video and verify playback', priority: 'high', dependencies: ['task-yt2'], executionMethod: 'browser_action', completionCriteria: 'Video playing cleanly' },
            ],
          };
        } else if (promptText.includes('Verify whether the overall user objective')) {
          const isPlaying = promptText.includes('playing=true');
          replyObj = {
            objectiveCompleted: isPlaying,
            summary: isPlaying
              ? 'Opened YouTube in a new tab, searched for "Blender 3D modeling", selected "Blender 3D Modeling for Complete Beginners", and confirmed that playback started.'
              : 'Video page did not start active playback.',
            evidence: isPlaying ? ['Media playback verified active on watch page'] : [],
            remainingGaps: isPlaying ? [] : ['Video playback has not started yet'],
          };
        } else if (promptText.includes('CURRENT TASK (task-yt1)')) {
          if (obs.includes('/youtube')) {
            replyObj = { taskId: 'task-yt1', type: 'complete_task', rationale: 'YouTube opened in new tab', expectedOutcome: 'Ready to search' };
          } else {
            replyObj = { taskId: 'task-yt1', type: 'open_tab', url: `${youtubeBaseUrl}/youtube`, rationale: 'Open YouTube in a new browser tab', expectedOutcome: 'YouTube loads' };
          }
        } else if (promptText.includes('CURRENT TASK (task-yt2)')) {
          if (obs.includes('/youtube-results')) {
            replyObj = { taskId: 'task-yt2', type: 'complete_task', rationale: 'Search results loaded', expectedOutcome: 'Results visible' };
          } else if (promptText.includes('LAST ACTION RESULT: type -> ok=true')) {
            replyObj = { taskId: 'task-yt2', type: 'click', target: { accessibleName: 'Search', role: 'button' }, rationale: 'Submit search query', expectedOutcome: 'Search results appear' };
          } else {
            replyObj = { taskId: 'task-yt2', type: 'type', target: { placeholder: 'Search' }, text: 'Blender 3D modeling', rationale: 'Enter Blender 3D modeling in search input', expectedOutcome: 'Search bar holds query' };
          }
        } else if (promptText.includes('CURRENT TASK (task-yt3)')) {
          if (obs.includes('/youtube-watch') && obs.includes('playing=true')) {
            replyObj = { taskId: 'task-yt3', type: 'complete_task', rationale: 'Video playback active on watch page', expectedOutcome: 'Done' };
          } else if (obs.includes('/youtube-watch')) {
            replyObj = { taskId: 'task-yt3', type: 'click', target: { accessibleName: 'Play (k)' }, rationale: 'Start playback', expectedOutcome: 'Playback active' };
          } else {
            replyObj = { taskId: 'task-yt3', type: 'click', target: { text: 'Blender 3D Modeling for Complete Beginners' }, rationale: 'Select relevant Blender 3D modeling video', expectedOutcome: 'Video watch page opens' };
          }
        } else {
          replyObj = { taskId: 'task-yt3', type: 'complete_task', rationale: 'Done', expectedOutcome: 'Done' };
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: JSON.stringify(replyObj) } }] }));
        return;
      }

      if (promptText.includes('Complex DOM and multi-tab research')) {
        let replyObj: Record<string, unknown>;
        if (promptText.includes('Phase A Understanding')) {
          replyObj = {
            objective: 'Complex DOM and multi-tab research',
            tasks: [
              { id: 'task-c1', description: 'Select Continue in Pro Tier', priority: 'high', dependencies: [], executionMethod: 'browser_action', completionCriteria: 'Pro Selected' },
              { id: 'task-c2', description: 'Apply ALPHA-9 inside Shadow DOM', priority: 'high', dependencies: ['task-c1'], executionMethod: 'browser_action', completionCriteria: 'Shadow:ALPHA-9' },
              { id: 'task-c3', description: 'Trigger Frame Ping in iframe', priority: 'medium', dependencies: ['task-c2'], executionMethod: 'browser_action', completionCriteria: 'Frame OK' },
              { id: 'task-c4', description: 'Inspect docs tab and complete comparison', priority: 'medium', dependencies: ['task-c3'], executionMethod: 'browser_action', completionCriteria: 'Priority High and Latency 12ms entered' },
            ],
          };
        } else if (promptText.includes('Verify whether the overall user objective')) {
          replyObj = {
            objectiveCompleted: true,
            summary: 'Verified Pro Tier, Shadow DOM, iframe, ARIA combobox, and multi-tab comparison.',
            remainingGaps: [],
          };
        } else if (promptText.includes('CURRENT TASK (task-c1)')) {
          const obs = promptText.split('CURRENT MINIMAL OBSERVATION:').pop() || '';
          if (obs.includes('Pro Selected')) {
            replyObj = { taskId: 'task-c1', type: 'complete_task', rationale: 'Pro tier selected cleanly', expectedOutcome: 'Done', resultNote: 'Pro Tier verified' };
          } else if (!promptText.includes('RECOVERY NOTE')) {
            replyObj = { taskId: 'task-c1', type: 'click', target: { text: 'Continue' }, rationale: 'Try clicking Continue button', expectedOutcome: 'Selects tier' };
          } else {
            replyObj = { taskId: 'task-c1', type: 'click', target: { text: 'Continue', containerHint: 'Pro Tier' }, rationale: 'Disambiguate Pro Tier Continue', expectedOutcome: 'Pro Selected' };
          }
        } else if (promptText.includes('CURRENT TASK (task-c2)')) {
          const obs = promptText.split('CURRENT MINIMAL OBSERVATION:').pop() || '';
          if (obs.includes('Shadow:ALPHA-9')) {
            replyObj = { taskId: 'task-c2', type: 'complete_task', rationale: 'Shadow DOM applied ALPHA-9', expectedOutcome: 'Done', resultNote: 'Shadow DOM verified' };
          } else if (promptText.includes('LAST ACTION RESULT: type -> ok=true')) {
            replyObj = { taskId: 'task-c2', type: 'click', target: { text: 'Apply Shadow' }, rationale: 'Click Shadow DOM button', expectedOutcome: 'Shadow:ALPHA-9' };
          } else {
            replyObj = { taskId: 'task-c2', type: 'type', target: { label: 'Shadow Code' }, text: 'ALPHA-9', rationale: 'Type into Shadow DOM input', expectedOutcome: 'Shadow Code holds ALPHA-9' };
          }
        } else if (promptText.includes('CURRENT TASK (task-c3)')) {
          const obs = promptText.split('CURRENT MINIMAL OBSERVATION:').pop() || '';
          if (obs.includes('Frame OK')) {
            replyObj = { taskId: 'task-c3', type: 'complete_task', rationale: 'Iframe button worked', expectedOutcome: 'Done', resultNote: 'Iframe verified' };
          } else {
            replyObj = { taskId: 'task-c3', type: 'click', target: { text: 'Frame Ping' }, rationale: 'Click button inside same-origin iframe', expectedOutcome: 'Frame OK' };
          }
        } else if (promptText.includes('CURRENT TASK (task-c4)')) {
          const hasCrossTabSpec = promptText.includes('Spec Latency: 12ms');
          const obs = promptText.split('CURRENT MINIMAL OBSERVATION:').pop() || '';
          const onComplexPage = obs.includes('Complex Workflow Portal');
          if (obs.includes('value="Latency: 12ms"') && obs.includes('text="High"')) {
            replyObj = { taskId: 'task-c4', type: 'complete_task', rationale: 'Comparison complete', expectedOutcome: 'Done', resultNote: 'Multi-tab comparison verified' };
          } else if (!hasCrossTabSpec && onComplexPage) {
            replyObj = { taskId: 'task-c4', type: 'open_tab', url: docsSourceUrl, rationale: 'Open API docs tab to inspect latency', expectedOutcome: 'Docs tab opens' };
          } else if (!onComplexPage) {
            replyObj = { taskId: 'task-c4', type: 'switch_tab', url: '/complex-app', rationale: 'Return to Complex DOM App with extracted latency 12ms', expectedOutcome: 'Switched back to complex-app' };
          } else if (!obs.includes('text="High"')) {
            replyObj = { taskId: 'task-c4', type: 'select_option', target: { accessibleName: 'Priority Level', role: 'combobox' }, optionValue: 'High', rationale: 'Set ARIA priority to High', expectedOutcome: 'Priority High' };
          } else {
            replyObj = { taskId: 'task-c4', type: 'type', target: { label: 'Comparison Result' }, text: 'Latency: 12ms', rationale: 'Enter extracted 12ms latency into comparison field', expectedOutcome: 'Input holds Latency: 12ms' };
          }
        } else {
          replyObj = { taskId: 'task-c4', type: 'complete_task', rationale: 'Done', expectedOutcome: 'Done' };
        }

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ model: body.model, choices: [{ message: { content: JSON.stringify(replyObj) } }] }));
        return;
      }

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
      complexAppUrl = `http://127.0.0.1:${addr.port}/complex-app`;
      docsSourceUrl = `http://127.0.0.1:${addr.port}/docs-source`;
      youtubeBaseUrl = `http://127.0.0.1:${addr.port}`;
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

    // Return to Agent view, select the Demo Automation App tab, and start autonomous task
    await sidePanelPage.getByRole('button', { name: 'Agent', exact: true }).click();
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

    // Verify real-time viewport activity border appears on target page during active execution
    await expect(targetPage.locator('#__browser_automation_viewport_overlay__')).toBeAttached({
      timeout: 15000,
    });

    // Wait for recovery + approval gate on Save Profile click
    await expect(sidePanelPage.getByText(/User Approval Required: click/i)).toBeVisible({
      timeout: 20000,
    });
    await expect(targetPage.locator('#__browser_automation_viewport_overlay__')).toHaveAttribute(
      'data-status',
      'waiting'
    );

    // Approve action and verify completion + automatic removal of viewport glow overlay
    await sidePanelPage.getByRole('button', { name: 'Approve Action' }).click();
    await expect(sidePanelPage.getByTestId('agent-status-badge')).toHaveText('Completed', {
      timeout: 15000,
    });
    await expect(targetPage.locator('#status-msg')).toHaveText('Profile saved for Ada');
    await expect(targetPage.locator('#__browser_automation_viewport_overlay__')).toHaveCount(0, {
      timeout: 6000,
    });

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
    await sidePanelPage.getByRole('button', { name: 'Agent', exact: true }).click();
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
    await sidePanelPage.getByRole('button', { name: 'Agent', exact: true }).click();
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
    await sidePanelPage.getByRole('button', { name: 'Agent', exact: true }).click();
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
    await sidePanelPage.getByPlaceholder('e.g. qwen2.5-vl-7b-instruct').fill('qwen2.5-coder-7b-instruct');
    await sidePanelPage.getByRole('button', { name: /Save & Test AI Connection/i }).click();

    await sidePanelPage.getByRole('button', { name: 'Agent', exact: true }).click();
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

test('automates Shadow DOM, same-origin iframe, ARIA combobox, ambiguous disambiguation, and multi-tab comparison in Chromium', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-auto-complex-e2e-'));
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

    const complexPage = await context.newPage();
    await complexPage.goto(complexAppUrl, { waitUntil: 'load' });
    await expect(complexPage.getByRole('heading', { name: 'Complex Workflow Portal' })).toBeVisible();

    const sidePanelPage = await context.newPage();
    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);
    await expect(sidePanelPage.getByRole('heading', { name: 'BROWSER-AUTOMATION' })).toBeVisible();

    // Configure Local AI mode & allow navigation in agent.md without approval popups on localhost
    await sidePanelPage.getByRole('button', { name: 'agent.md', exact: true }).click();
    const mdEditor = sidePanelPage.getByLabel('agent.md editor');
    const mdText = await mdEditor.inputValue();
    await mdEditor.fill(mdText.replace('require_approval_actions: navigate, insert_code', 'require_approval_actions: insert_code'));
    await sidePanelPage.getByRole('button', { name: /Save agent\.md/i }).click();
    await expect(sidePanelPage.getByText(/agent\.md saved/i)).toBeVisible();

    await sidePanelPage.getByRole('button', { name: 'Settings' }).click();
    await sidePanelPage.getByRole('button', { name: 'Local AI' }).click();
    await sidePanelPage.getByPlaceholder('http://127.0.0.1:1234/v1').fill(aiEndpoint);
    await sidePanelPage.getByPlaceholder('e.g. qwen2.5-vl-7b-instruct').fill('qwen2.5-coder-7b-instruct');
    await sidePanelPage.getByRole('button', { name: /Save & Test AI Connection/i }).click();
    await expect(sidePanelPage.getByRole('button', { name: 'AI Status: Connected' })).toBeVisible({ timeout: 10000 });

    await sidePanelPage.getByRole('button', { name: 'Agent', exact: true }).click();
    await sidePanelPage.getByRole('button', { name: 'Refresh Tabs' }).click();
    const targetTabSelect = sidePanelPage.getByLabel('Target Browser Tab');
    const complexOption = await targetTabSelect.locator('option', { hasText: 'Complex DOM App' }).getAttribute('value');
    if (complexOption) {
      await targetTabSelect.selectOption(complexOption);
    }

    await sidePanelPage
      .getByLabel('Autonomous task objective')
      .fill('Complex DOM and multi-tab research');
    await sidePanelPage.getByRole('button', { name: 'Start', exact: true }).click();

    await expect(sidePanelPage.getByTestId('agent-status-badge')).toHaveText('Completed', {
      timeout: 30000,
    });

    await expect(complexPage.locator('#tier-status')).toHaveText('Pro Selected');
    await expect(complexPage.locator('#shadow-status')).toHaveText('Shadow:ALPHA-9');
    await expect(complexPage.locator('#iframe-result')).toHaveText('Frame OK');
    await expect(complexPage.locator('#prio-btn')).toHaveText('High');
    await expect(complexPage.locator('#comp-summary')).toHaveValue('Latency: 12ms');

    // Verify Dashboard tailored response & expandable Execution details drawer
    await expect(sidePanelPage.getByTestId('completion-report-card')).toContainText('Verified Pro Tier, Shadow DOM');
    await sidePanelPage.getByRole('button', { name: /Execution details/i }).click();
    await sidePanelPage.getByRole('button', { name: /Select Continue in Pro Tier/i }).click();
    await expect(sidePanelPage.getByTestId('task-inspector-task-c1')).toContainText('Pro Tier verified');
    await sidePanelPage.getByRole('button', { name: /Timeline \(/i }).click();
    await expect(sidePanelPage.getByText(/#1 click/i)).toBeVisible();
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('verifies Google Gemini API vision preset, non-vision warning, companion installer ID, and viewport glow in Chromium', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-auto-visual-e2e-'));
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

    const demoPage = await context.newPage();
    await demoPage.goto(targetAppUrl, { waitUntil: 'load' });

    const sidePanelPage = await context.newPage();
    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);
    await expect(sidePanelPage.getByRole('heading', { name: 'BROWSER-AUTOMATION' })).toBeVisible();

    // 1. Verify Cloud API -> Google Gemini API vision capability feedback
    await sidePanelPage.getByRole('button', { name: 'Settings' }).click();
    await sidePanelPage.getByRole('button', { name: 'Cloud API' }).click();
    const providerSelect = sidePanelPage.locator('select').first();
    await providerSelect.selectOption('google_gemini');
    await expect(sidePanelPage.getByText(/Vision capable: supports screenshot-based Visual Computer Use/i)).toBeVisible();

    // 2. Verify Local AI text-only warning feedback
    await sidePanelPage.getByRole('button', { name: 'Local AI' }).click();
    await sidePanelPage
      .getByPlaceholder('e.g. qwen2.5-vl-7b-instruct')
      .fill('qwen2.5-coder-7b-instruct');
    await expect(sidePanelPage.getByText(/Text-only model: Visual Computer Use requires a vision model/i)).toBeVisible();

    // 3. Verify Limits / Execution Mode & Companion Installer command contains exact extension ID
    await sidePanelPage.getByRole('button', { name: 'Limits' }).click();
    await expect(sidePanelPage.getByLabel('Primary Execution Engine')).toHaveValue('visual_computer_use');
    await expect(sidePanelPage.getByText(new RegExp(`-ExtensionId "${extensionId}"`))).toBeVisible();

    // 4. Verify live Viewport Activity Glow renders in real Chromium content script
    const tabs = await sidePanelPage.evaluate(async () => {
      const list = await chrome.tabs.query({});
      return list.map((t) => ({ id: t.id, url: t.url }));
    });
    const demoTab = tabs.find((t) => (t.url ?? '').includes(new URL(targetAppUrl).host));
    expect(demoTab?.id).toBeDefined();

    await sidePanelPage.evaluate(async (tabId) => {
      await chrome.tabs.sendMessage(tabId, {
        type: 'BROWSER_ACTIVITY_INDICATOR',
        payload: { status: 'active', phase: 'observing', label: 'Observing browser screen...' },
      });
    }, demoTab!.id!);

    const overlay = demoPage.locator('#__browser_automation_viewport_overlay__');
    await expect(overlay).toBeAttached({ timeout: 5000 });
    await expect(overlay).toHaveAttribute('data-phase', 'observing');
    await expect(overlay).toHaveAttribute('data-status', 'active');

    await sidePanelPage.evaluate(async (tabId) => {
      await chrome.tabs.sendMessage(tabId, {
        type: 'BROWSER_ACTIVITY_INDICATOR',
        payload: { status: 'idle', phase: 'idle', label: '' },
      });
    }, demoTab!.id!);
    await expect(overlay).toHaveCount(0);
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});

test('opens new tab, navigates to YouTube, searches Blender 3D modeling, plays video, shows live glowing activity, and returns tailored verdict in Chromium', async () => {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'browser-auto-youtube-e2e-'));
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

    const initialPage = await context.newPage();
    await initialPage.goto(targetAppUrl, { waitUntil: 'load' });

    const sidePanelPage = await context.newPage();
    await sidePanelPage.goto(`chrome-extension://${extensionId}/sidepanel/index.html`);
    await expect(sidePanelPage.getByRole('heading', { name: 'BROWSER-AUTOMATION' })).toBeVisible();

    // Configure agent.md cleanly so localhost navigation doesn't interrupt test flow
    await sidePanelPage.getByRole('button', { name: 'agent.md', exact: true }).click();
    const mdEditor = sidePanelPage.getByLabel('agent.md editor');
    const mdText = await mdEditor.inputValue();
    await mdEditor.fill(mdText.replace('require_approval_actions: navigate, insert_code', 'require_approval_actions: insert_code'));
    await sidePanelPage.getByRole('button', { name: /Save agent\.md/i }).click();

    await sidePanelPage.getByRole('button', { name: 'Settings' }).click();
    await sidePanelPage.getByRole('button', { name: 'Local AI' }).click();
    await sidePanelPage.getByPlaceholder('http://127.0.0.1:1234/v1').fill(aiEndpoint);
    await sidePanelPage.getByPlaceholder('e.g. qwen2.5-vl-7b-instruct').fill('qwen2.5-vl-7b-instruct');
    await sidePanelPage.getByRole('button', { name: /Save & Test AI Connection/i }).click();
    await expect(sidePanelPage.getByRole('button', { name: 'AI Status: Connected' })).toBeVisible({ timeout: 10000 });

    await sidePanelPage.getByRole('button', { name: 'Agent', exact: true }).click();
    await sidePanelPage.getByRole('button', { name: 'Refresh Tabs' }).click();
    const targetTabSelect = sidePanelPage.getByLabel('Target Browser Tab');
    const initialOpt = await targetTabSelect.locator('option', { hasText: 'Demo Automation App' }).getAttribute('value');
    if (initialOpt) {
      await targetTabSelect.selectOption(initialOpt);
    }

    await sidePanelPage
      .getByLabel('Autonomous task objective')
      .fill(
        'Open a new tab, go to YouTube, search for a video about Blender 3D modeling, select a relevant video, and play it.'
      );
    await sidePanelPage.getByRole('button', { name: 'Start', exact: true }).click();

    // Live glowing monochrome text appears during active execution
    await expect(sidePanelPage.getByTestId('live-activity-stream')).toBeVisible({ timeout: 10000 });

    // Agent completes execution & verifies playback
    await expect(sidePanelPage.getByTestId('agent-status-badge')).toHaveText('Completed', {
      timeout: 30000,
    });

    // Confirm a new YouTube watch tab opened cleanly in Chromium and playback actually started & advanced
    const watchPage = context.pages().find((p) => p.url().includes('/youtube-watch'));
    expect(watchPage).toBeDefined();
    const playbackStats = await watchPage!.evaluate(async () => {
      const vid = document.getElementById('player') as HTMLVideoElement;
      const t1 = vid.currentTime;
      await new Promise((r) => setTimeout(r, 400));
      const t2 = vid.currentTime;
      return { paused: vid.paused, t1, t2 };
    });
    expect(playbackStats.paused).toBe(false);
    expect(playbackStats.t2).toBeGreaterThan(playbackStats.t1);

    // Viewport glow auto-clears after completion
    await expect(watchPage!.locator('#__browser_automation_viewport_overlay__')).toHaveCount(0, {
      timeout: 6000,
    });

    // Final verdict is tailored to the YouTube task (no generic template)
    const finalVerdict = sidePanelPage.getByTestId('completion-report-card');
    await expect(finalVerdict).toContainText('Blender 3D Modeling for Complete Beginners');
    await expect(finalVerdict).toContainText('playback started');
    await expect(finalVerdict).not.toContainText('Completed Report');
    await expect(finalVerdict).not.toContainText('Accomplished:');
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
