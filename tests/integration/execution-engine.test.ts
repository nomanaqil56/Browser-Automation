import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AutonomousExecutionEngine } from '@/agent/execution-engine';
import { AIClient } from '@/ai/ai-client';
import { BrowserTabController } from '@/browser/tab-controller';
import { createContentController } from '@/content/content-script';
import type { GeminiWebBridge } from '@/gemini/gemini-bridge';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import { saveAutonomousState } from '@/storage/agent-storage';
import { saveSettings } from '@/storage/settings';

function makeSimulatedPage() {
  const doc = new DOMParser().parseFromString(
    `<!doctype html>
    <html>
      <head><title>Demo Workflow App</title></head>
      <body>
        <main>
          <h1>Invoice Form</h1>
          <label for="customer-field">Customer Name</label>
          <input id="customer-field" type="text" />
          <button id="save-btn" type="button">Save Entry</button>
          <div id="result" role="status"></div>
        </main>
      </body>
    </html>`,
    'text/html'
  );
  const btn = doc.querySelector('#save-btn')!;
  const resEl = doc.querySelector('#result')!;
  btn.addEventListener('click', () => {
    const val = (doc.querySelector('#customer-field') as HTMLInputElement).value;
    resEl.textContent = `Saved invoice for ${val}`;
  });
  return doc;
}

describe('AutonomousExecutionEngine Integration', () => {
  beforeEach(async () => {
    await chrome.storage.local.clear();
    await saveSettings(structuredClone(DEFAULT_SETTINGS));
  });

  it('executes full Observe-Think-Validate-Act-Verify loop via Gemini Web until objective completion', async () => {
    const doc = makeSimulatedPage();
    const contentCtrl = createContentController(doc, 'http://127.0.0.1:4100/invoice');
    const tabCtrl = new BrowserTabController();

    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValue([
      { id: 50, url: 'http://127.0.0.1:4100/invoice', title: 'Demo Workflow App', active: true } as chrome.tabs.Tab,
    ]);
    vi.mocked(
      chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
    ).mockResolvedValue(
      { id: 50, url: 'http://127.0.0.1:4100/invoice', title: 'Demo Workflow App', active: true, status: 'complete' } as chrome.tabs.Tab
    );
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId, msg) => {
      return contentCtrl.handleMessage(msg);
    });

    // Scripted Gemini Web Bridge responses covering Plan -> Type -> Complete task-001 -> Click -> Complete task-002 -> Final Verify
    let step = 0;
    const responses = [
      // 1. Planning response
      JSON.stringify({
        objective: 'Enter Acme Corp and save entry',
        targetWebsites: ['http://127.0.0.1:4100/invoice'],
        requiredResources: ['Invoice Form'],
        constraints: ['Do not navigate away'],
        completionConditions: ['Saved banner shows Acme Corp'],
        tasks: [
          {
            id: 'task-001',
            description: 'Fill Customer Name with Acme Corp',
            priority: 'high',
            dependencies: [],
            executionMethod: 'browser_action',
            completionCriteria: 'Customer Name equals Acme Corp',
          },
          {
            id: 'task-002',
            description: 'Click Save Entry button',
            priority: 'high',
            dependencies: ['task-001'],
            executionMethod: 'browser_action',
            completionCriteria: 'Banner shows Saved invoice for Acme Corp',
          },
        ],
      }),
      // 2. Step for task-001: type Acme Corp
      JSON.stringify({
        taskId: 'task-001',
        type: 'type',
        target: { label: 'Customer Name' },
        text: 'Acme Corp',
        rationale: 'Enter customer name',
        expectedOutcome: 'Field holds Acme Corp',
      }),
      // 3. Complete task-001
      JSON.stringify({
        taskId: 'task-001',
        type: 'complete_task',
        rationale: 'Customer Name updated cleanly',
        expectedOutcome: 'Proceed to task-002',
        resultNote: 'Entered Acme Corp',
      }),
      // 4. Step for task-002: click Save Entry
      JSON.stringify({
        taskId: 'task-002',
        type: 'click',
        target: { text: 'Save Entry', role: 'button' },
        rationale: 'Save the invoice entry',
        expectedOutcome: 'Result banner shows Saved invoice for Acme Corp',
      }),
      // 5. Complete task-002
      JSON.stringify({
        taskId: 'task-002',
        type: 'complete_task',
        rationale: 'Observed Saved invoice for Acme Corp',
        expectedOutcome: 'All tasks done',
        resultNote: 'Saved banner verified',
      }),
      // 6. Final verification
      JSON.stringify({
        objectiveCompleted: true,
        summary: 'Successfully entered Acme Corp and saved the invoice.',
        remainingGaps: [],
      }),
    ];

    const fakeGemini = {
      checkStatus: vi.fn(async () => ({
        state: 'connected' as const,
        tabId: 90,
        url: 'https://gemini.google.com/app',
        title: 'Google Gemini',
        authenticated: true,
        interfaceReady: true,
        isGenerating: false,
        messageCount: 0,
        lastCheckedAt: Date.now(),
      })),
      sendPrompt: vi.fn(async () => {
        const text = responses[step] ?? responses[responses.length - 1]!;
        step++;
        return {
          text,
          responseIndex: step,
          conversationUrl: 'https://gemini.google.com/app',
          completedAt: Date.now(),
          durationMs: 25,
          tabId: 90,
        };
      }),
      cancelPrompt: vi.fn(async () => true),
      openOrFocusGeminiTab: vi.fn(),
      listGeminiTabs: vi.fn(async () => []),
      findGeminiTab: vi.fn(async () => null),
      startNewChat: vi.fn(async () => true),
    } as unknown as GeminiWebBridge;

    const engine = new AutonomousExecutionEngine({
      geminiBridge: fakeGemini,
      tabController: tabCtrl,
      aiClient: new AIClient(),
    });

    await engine.startTask({ objective: 'Enter Acme Corp and save entry', targetTabId: 50 });

    await vi.waitFor(
      () => {
        expect(engine.getState()?.status).toBe('completed');
      },
      { timeout: 5000 }
    );

    const finalState = engine.getState()!;
    expect(finalState.plan?.tasks.every((t) => t.status === 'completed')).toBe(true);
    expect(finalState.totalActionsExecuted).toBe(2);
    expect(finalState.checkpoints).toHaveLength(2);
    expect(finalState.checkpoints.every((cp) => cp.outcome === 'succeeded')).toBe(true);
    expect(finalState.lastSuccessfulResponseAt).toBeGreaterThan(0);
    expect((doc.querySelector('#result') as HTMLElement).textContent).toBe(
      'Saved invoice for Acme Corp'
    );
    expect(finalState.finalSummary).toContain('Acme Corp');
  });

  it('recovers from ELEMENT_NOT_FOUND, supports approval gate, and pauses on service worker restart', async () => {
    const doc = makeSimulatedPage();
    const contentCtrl = createContentController(doc, 'http://127.0.0.1:4100/invoice');
    const tabCtrl = new BrowserTabController();

    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValue([
      { id: 50, url: 'http://127.0.0.1:4100/invoice', title: 'Demo Workflow App', active: true } as chrome.tabs.Tab,
    ]);
    vi.mocked(
      chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
    ).mockResolvedValue(
      { id: 50, url: 'http://127.0.0.1:4100/invoice', title: 'Demo Workflow App', active: true, status: 'complete' } as chrome.tabs.Tab
    );
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId, msg) => {
      return contentCtrl.handleMessage(msg);
    });

    let callIdx = 0;
    const scripted = [
      // Plan
      JSON.stringify({
        objective: 'Recover missing element then finish',
        tasks: [
          {
            id: 'task-001',
            description: 'Click Save button',
            priority: 'high',
            dependencies: [],
            executionMethod: 'browser_action',
            completionCriteria: 'Button clicked',
          },
        ],
      }),
      // First attempt targets non-existent button -> triggers ELEMENT_NOT_FOUND -> recovery
      JSON.stringify({
        taskId: 'task-001',
        type: 'click',
        target: { text: 'NonExistentButton' },
        rationale: 'Try missing locator',
        expectedOutcome: 'Click',
      }),
      // Second attempt after recovery feedback picks real Save Entry button with explicit approval flag
      JSON.stringify({
        taskId: 'task-001',
        type: 'click',
        target: { text: 'Save Entry' },
        rationale: 'Use verified Save Entry button',
        expectedOutcome: 'Result updated',
        requiresApproval: true,
      }),
      // Complete
      JSON.stringify({
        taskId: 'task-001',
        type: 'complete_task',
        rationale: 'Clicked Save Entry',
        expectedOutcome: 'Done',
      }),
      // Verify
      JSON.stringify({
        objectiveCompleted: true,
        summary: 'Recovered and completed with approval.',
        remainingGaps: [],
      }),
    ];

    const fakeGemini = {
      checkStatus: vi.fn(async () => ({
        state: 'connected' as const,
        tabId: 90,
        url: 'https://gemini.google.com/app',
        title: 'Google Gemini',
        authenticated: true,
        interfaceReady: true,
        isGenerating: false,
        messageCount: 0,
        lastCheckedAt: Date.now(),
      })),
      sendPrompt: vi.fn(async () => {
        const text = scripted[callIdx] ?? scripted[scripted.length - 1]!;
        callIdx++;
        return {
          text,
          responseIndex: callIdx,
          conversationUrl: 'https://gemini.google.com/app',
          completedAt: Date.now(),
          durationMs: 10,
          tabId: 90,
        };
      }),
      cancelPrompt: vi.fn(async () => true),
    } as unknown as GeminiWebBridge;

    const engine = new AutonomousExecutionEngine({
      geminiBridge: fakeGemini,
      tabController: tabCtrl,
      aiClient: new AIClient(),
    });

    await engine.startTask({ objective: 'Recover missing element then finish', targetTabId: 50 });

    // Wait until approval gate triggers after recovery succeeds
    await vi.waitFor(
      () => {
        expect(engine.getState()?.status).toBe('waiting_approval');
      },
      { timeout: 6000 }
    );

    expect(engine.getState()?.recoveryNotes.length).toBeGreaterThan(0);
    await engine.resolveApproval(true);

    await vi.waitFor(
      () => {
        expect(engine.getState()?.status).toBe('completed');
      },
      { timeout: 5000 }
    );

    // Test service worker restart reconciliation with an interrupted running session
    const interrupted = structuredClone(engine.getState()!);
    interrupted.status = 'running';
    await saveAutonomousState(interrupted);

    const freshEngineAfterRestart = new AutonomousExecutionEngine({
      geminiBridge: fakeGemini,
      tabController: tabCtrl,
      aiClient: new AIClient(),
    });
    const reconciled = await freshEngineAfterRestart.hydrateOrReconcile();
    expect(reconciled?.status).toBe('paused_ambiguous');
    expect(reconciled?.blockerReason).toMatch(/restarted/i);
  });

  it('uses Chrome 120+ compliant 0.5 min alarm and offers permissioned AI fallback before switching providers', async () => {
    const http = await import('node:http');
    const doc = makeSimulatedPage();
    const contentCtrl = createContentController(doc, 'http://127.0.0.1:4100/invoice');
    const tabCtrl = new BrowserTabController();

    let localStep = 0;
    const localResponses = [
      JSON.stringify({
        objective: 'Fallback fill and verify',
        tasks: [
          {
            id: 'task-001',
            description: 'Complete via fallback',
            priority: 'high',
            dependencies: [],
            executionMethod: 'verification',
            completionCriteria: 'Verified complete',
          },
        ],
      }),
      JSON.stringify({
        taskId: 'task-001',
        type: 'complete_task',
        rationale: 'Completed with local fallback model',
        expectedOutcome: 'Done',
      }),
      JSON.stringify({
        objectiveCompleted: true,
        summary: 'Completed via approved Local AI fallback.',
        remainingGaps: [],
      }),
    ];

    const fallbackServer = http.createServer((_req, res) => {
      const content = localResponses[localStep] ?? localResponses[localResponses.length - 1]!;
      localStep++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          model: 'local-fallback',
          choices: [{ message: { content } }],
        })
      );
    });

    await new Promise<void>((resolve) => fallbackServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (fallbackServer.address() as { port: number }).port;

    try {
      const customSettings = structuredClone(DEFAULT_SETTINGS);
      customSettings.ai.mode = 'gemini_web';
      customSettings.ai.local.endpoint = `http://127.0.0.1:${port}/v1`;
      customSettings.ai.local.model = 'local-fallback';
      await saveSettings(customSettings);

      vi.mocked(
        chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
      ).mockResolvedValue([
        { id: 50, url: 'http://127.0.0.1:4100/invoice', title: 'Demo Workflow App', active: true } as chrome.tabs.Tab,
      ]);
      vi.mocked(
        chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
      ).mockResolvedValue(
        { id: 50, url: 'http://127.0.0.1:4100/invoice', title: 'Demo Workflow App', active: true, status: 'complete' } as chrome.tabs.Tab
      );
      vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId, msg) =>
        contentCtrl.handleMessage(msg)
      );

      const signedOutGemini = {
        checkStatus: vi.fn(async () => ({
          state: 'unauthenticated' as const,
          tabId: 90,
          url: 'https://gemini.google.com/app',
          title: 'Sign in',
          authenticated: false,
          interfaceReady: false,
          isGenerating: false,
          messageCount: 0,
          lastCheckedAt: Date.now(),
          errorCode: 'GEMINI_AUTH_REQUIRED',
          errorMessage: 'Please sign in to Gemini.',
        })),
        sendPrompt: vi.fn(),
        cancelPrompt: vi.fn(async () => true),
      } as unknown as GeminiWebBridge;

      const alarmSpy = vi.mocked(chrome.alarms.create);
      alarmSpy.mockClear();

      const engine = new AutonomousExecutionEngine({
        geminiBridge: signedOutGemini,
        tabController: tabCtrl,
        aiClient: new AIClient(),
      });

      await engine.startTask({ objective: 'Run with fallback approval', targetTabId: 50 });

      await vi.waitFor(
        () => {
          expect(engine.getState()?.status).toBe('waiting_provider_fallback');
        },
        { timeout: 5000 }
      );

      expect(alarmSpy).toHaveBeenCalledWith('browser-automation-keepalive', { periodInMinutes: 0.5 });
      expect(engine.getState()?.pendingProviderFallback?.suggestedMode).toBe('local');
      await engine.resolveProviderFallback(true);

      await vi.waitFor(
        () => {
          expect(engine.getState()?.status).toBe('completed');
        },
        { timeout: 5000 }
      );

      expect(engine.getState()?.activeReasoningMode).toBe('local');
      expect(engine.getState()?.finalVerification?.objectiveCompleted).toBe(true);
    } finally {
      await new Promise<void>((resolve) => fallbackServer.close(() => resolve()));
    }
  });

  it('never hijacks Gemini tab, records permissionRequiredUrl on PERMISSION_DENIED, and never claims completed when final verification fails', async () => {
    const tabCtrl = new BrowserTabController();
    // Simulate only Gemini tab + restricted URL existing initially
    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValue([
      { id: 90, url: 'https://gemini.google.com/app', title: 'Google Gemini', active: true } as chrome.tabs.Tab,
    ]);
    vi.mocked(
      chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
    ).mockImplementation(async (id) => ({
      id,
      url: id === 90 ? 'https://gemini.google.com/app' : 'https://en.wikipedia.org/wiki/AI',
      title: 'Target Tab',
      active: true,
      status: 'complete',
    } as chrome.tabs.Tab));

    let callCount = 0;
    const scripted = [
      JSON.stringify({
        objective: 'Verify final check honesty',
        tasks: [
          {
            id: 'task-001',
            description: 'Complete single task',
            priority: 'high',
            dependencies: [],
            executionMethod: 'verification',
            completionCriteria: 'Done',
          },
        ],
      }),
      JSON.stringify({
        taskId: 'task-001',
        type: 'complete_task',
        rationale: 'Done',
        expectedOutcome: 'Proceed to final verification',
      }),
      // Final verification returns malformed non-JSON -> must pause honestly, not mark completed!
      'Not valid verification JSON at all',
    ];

    const fakeGemini = {
      checkStatus: vi.fn(async () => ({
        state: 'connected' as const,
        tabId: 90,
        url: 'https://gemini.google.com/app',
        title: 'Google Gemini',
        authenticated: true,
        interfaceReady: true,
        isGenerating: false,
        messageCount: 0,
        lastCheckedAt: Date.now(),
      })),
      sendPrompt: vi.fn(async () => {
        const text = scripted[callCount] ?? scripted[scripted.length - 1]!;
        callCount++;
        return {
          text,
          responseIndex: callCount,
          conversationUrl: 'https://gemini.google.com/app',
          completedAt: Date.now(),
          durationMs: 10,
          tabId: 90,
        };
      }),
      cancelPrompt: vi.fn(async () => true),
    } as unknown as GeminiWebBridge;

    const engine = new AutonomousExecutionEngine({
      geminiBridge: fakeGemini,
      tabController: tabCtrl,
      aiClient: new AIClient(),
    });

    const initialState = await engine.startTask({ objective: 'Verify final check honesty' });
    // Must never target Gemini tab 90 as automation target
    expect(initialState.targetTabId).toBeNull();

    await vi.waitFor(
      () => {
        expect(engine.getState()?.status).toBe('paused');
      },
      { timeout: 5000 }
    );
    expect(engine.getState()?.finalVerification?.objectiveCompleted).toBe(false);
    expect(engine.getState()?.blockerReason).toMatch(/verification failed/i);

    // Also verify PERMISSION_DENIED records permissionRequiredUrl cleanly
    callCount = 0;
    vi.spyOn(tabCtrl, 'observePage').mockRejectedValue(
      new (await import('@/shared/errors')).CodePilotError(
        'BROWSER',
        'PERMISSION_DENIED',
        'Site permission is required.'
      )
    );
    const engine2 = new AutonomousExecutionEngine({
      geminiBridge: fakeGemini,
      tabController: tabCtrl,
      aiClient: new AIClient(),
    });
    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValue([
      { id: 205, url: 'https://en.wikipedia.org/wiki/AI', title: 'Wikipedia', active: true } as chrome.tabs.Tab,
    ]);
    await engine2.startTask({ objective: 'Read Wikipedia' });
    await vi.waitFor(
      () => {
        expect(engine2.getState()?.status).toBe('paused');
      },
      { timeout: 5000 }
    );
    expect(engine2.getState()?.permissionRequiredUrl).toBe('https://en.wikipedia.org/wiki/AI');
  });

  it('replans and recovers autonomously when final verification fails, and drives viewport activity events', async () => {
    const doc = makeSimulatedPage();
    const contentCtrl = createContentController(doc, 'http://127.0.0.1:4100/invoice');
    const tabCtrl = new BrowserTabController();
    const indicatorEvents: Array<{ status: string; phase: string }> = [];

    vi.mocked(
      chrome.tabs.query as unknown as (q: chrome.tabs.QueryInfo) => Promise<chrome.tabs.Tab[]>
    ).mockResolvedValue([
      { id: 50, url: 'http://127.0.0.1:4100/invoice', title: 'Demo Workflow App', active: true } as chrome.tabs.Tab,
    ]);
    vi.mocked(
      chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>
    ).mockResolvedValue(
      { id: 50, url: 'http://127.0.0.1:4100/invoice', title: 'Demo Workflow App', active: true, status: 'complete' } as chrome.tabs.Tab
    );
    vi.mocked(chrome.tabs.sendMessage).mockImplementation(async (_tabId, msg) => {
      if (msg && typeof msg === 'object' && (msg as { type?: string }).type === 'BROWSER_ACTIVITY_INDICATOR') {
        const p = (msg as { payload: { status: string; phase: string } }).payload;
        indicatorEvents.push({ status: p.status, phase: p.phase });
      }
      return contentCtrl.handleMessage(msg);
    });

    let callIdx = 0;
    const scripted = [
      // 1. Initial Plan (omits Save click initially so verification catches it!)
      JSON.stringify({
        objective: 'Enter Grace and save invoice',
        tasks: [
          {
            id: 'task-001',
            description: 'Enter Grace',
            priority: 'high',
            dependencies: [],
            executionMethod: 'browser_action',
            completionCriteria: 'Customer Name equals Grace',
            expectedResult: 'Field displays Grace',
          },
        ],
      }),
      // 2. Type Grace
      JSON.stringify({
        taskId: 'task-001',
        type: 'type',
        target: { label: 'Customer Name' },
        text: 'Grace',
        rationale: 'Fill Customer Name',
        expectedOutcome: 'Field updated to Grace',
      }),
      // 3. Complete task-001
      JSON.stringify({
        taskId: 'task-001',
        type: 'complete_task',
        rationale: 'Typed Grace',
        expectedOutcome: 'Proceed to verify',
        resultNote: 'Input value verified Grace',
      }),
      // 4. First Final Verification fails -> Save Entry was not clicked yet!
      JSON.stringify({
        objectiveCompleted: false,
        summary: 'Name typed but Save Entry was not clicked.',
        remainingGaps: ['Save Entry button must be clicked so status shows Saved invoice for Grace'],
      }),
      // 5. Verification Recovery Replan produces corrective task-v01
      JSON.stringify({
        tasks: [
          {
            id: 'task-v01',
            description: 'Click Save Entry button',
            priority: 'high',
            dependencies: ['task-001'],
            executionMethod: 'browser_action',
            completionCriteria: 'Banner reads Saved invoice for Grace',
          },
        ],
      }),
      // 6. Click Save Entry for task-v01
      JSON.stringify({
        taskId: 'task-v01',
        type: 'click',
        target: { text: 'Save Entry' },
        rationale: 'Click Save Entry to satisfy missing criterion',
        expectedOutcome: 'Banner updates',
      }),
      // 7. Complete task-v01
      JSON.stringify({
        taskId: 'task-v01',
        type: 'complete_task',
        rationale: 'Banner confirmed Saved invoice for Grace',
        expectedOutcome: 'Done',
        resultNote: 'Confirmed saved banner',
      }),
      // 8. Second Final Verification succeeds!
      JSON.stringify({
        objectiveCompleted: true,
        summary: 'Recovered after verification check and saved invoice for Grace.',
        expectedResults: ['Customer Grace entered', 'Invoice saved'],
        actualResults: ['Saved invoice for Grace displayed'],
        evidence: ['DOM banner confirms Saved invoice for Grace'],
        remainingGaps: [],
      }),
    ];

    const fakeGemini = {
      checkStatus: vi.fn(async () => ({
        state: 'connected' as const,
        tabId: 90,
        url: 'https://gemini.google.com/app',
        title: 'Google Gemini',
        authenticated: true,
        interfaceReady: true,
        isGenerating: false,
        messageCount: 0,
        lastCheckedAt: Date.now(),
      })),
      sendPrompt: vi.fn(async () => {
        const text = scripted[callIdx] ?? scripted[scripted.length - 1]!;
        callIdx++;
        return {
          text,
          responseIndex: callIdx,
          conversationUrl: 'https://gemini.google.com/app',
          completedAt: Date.now(),
          durationMs: 10,
          tabId: 90,
        };
      }),
      cancelPrompt: vi.fn(async () => true),
    } as unknown as GeminiWebBridge;

    const engine = new AutonomousExecutionEngine({
      geminiBridge: fakeGemini,
      tabController: tabCtrl,
      aiClient: new AIClient(),
    });

    await engine.startTask({ objective: 'Enter Grace and save invoice', targetTabId: 50 });

    await vi.waitFor(
      () => {
        expect(engine.getState()?.status).toBe('completed');
      },
      { timeout: 6000 }
    );

    const state = engine.getState()!;
    expect(state.verificationAttempts).toBe(1);
    expect(state.finalVerification?.objectiveCompleted).toBe(true);
    expect(state.finalVerification?.evidence).toContain('DOM banner confirms Saved invoice for Grace');
    expect((doc.querySelector('#result') as HTMLElement).textContent).toBe('Saved invoice for Grace');
    expect(state.plan?.tasks.find((t) => t.id === 'task-001')?.evidence?.length).toBeGreaterThan(0);
    expect(indicatorEvents.some((e) => e.phase === 'typing')).toBe(true);
    expect(indicatorEvents.some((e) => e.phase === 'clicking')).toBe(true);
    expect(indicatorEvents.some((e) => e.status === 'completed')).toBe(true);
  });
});
