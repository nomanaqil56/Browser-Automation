import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AutonomousExecutionEngine } from '@/agent/execution-engine';
import { AIClient } from '@/ai/ai-client';
import { BrowserTabController } from '@/browser/tab-controller';
import { VIEWPORT_OVERLAY_ID, ViewportActivityIndicator } from '@/content/activity-indicator';
import { createGeminiContentController } from '@/content/gemini-content';
import type { NativeCompanionBridge } from '@/computer-use';
import type { GeminiWebBridge } from '@/gemini/gemini-bridge';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import type { NativeCompanionStatus, ScreenCaptureResult } from '@/shared/types';
import { loadLocalAgentLogs } from '@/storage/agent-storage';
import { saveSettings } from '@/storage/settings';

function makeFrame(tag: string, title = 'Demo Visual Page - Google Chrome'): ScreenCaptureResult {
  return {
    ok: true,
    scope: 'browser_window',
    mimeType: 'image/jpeg',
    dataUrl: `data:image/jpeg;base64,${tag.repeat(120)}`,
    byteLength: 2048,
    imageWidth: 1280,
    imageHeight: 800,
    screenLeft: 0,
    screenTop: 0,
    screenWidth: 2560,
    screenHeight: 1600,
    dpiScale: 2,
    virtualDesktop: { left: 0, top: 0, width: 2560, height: 1600 },
    window: {
      hwnd: 4242,
      title,
      processName: 'chrome.exe',
      bounds: { left: 0, top: 0, right: 2560, bottom: 1600, width: 2560, height: 1600 },
      dpiScale: 2,
    },
    capturedAt: Date.now(),
  };
}

function createConnectedBridgeMock(options?: {
  frames?: ScreenCaptureResult[];
  disconnectOnCaptureIndex?: number;
}) {
  let frameIndex = 0;
  const frames = options?.frames ?? [makeFrame('A'), makeFrame('B'), makeFrame('C'), makeFrame('D')];
  const recordedCommands: Array<{ cmd: string; params: Record<string, unknown> }> = [];
  let status: NativeCompanionStatus = {
    state: 'connected',
    hostName: 'com.browserautomation.companion',
    connected: true,
    version: '3.0.0',
    platform: 'Windows',
    dpiAwareness: 'Per-Monitor v2',
    extensionId: 'test-ext-id',
    browserProcess: 'chrome.exe',
    screenAvailable: true,
    virtualDesktop: { left: 0, top: 0, width: 2560, height: 1600 },
    lastCheckedAt: Date.now(),
  };

  const bridge = {
    getCachedStatus: () => ({ ...status }),
    checkStatus: vi.fn(async () => ({ ...status })),
    focusBrowserWindow: vi.fn(async () => ({ focused: true })),
    captureScreen: vi.fn(async () => {
      const currentIdx = frameIndex++;
      if (
        typeof options?.disconnectOnCaptureIndex === 'number' &&
        currentIdx >= options.disconnectOnCaptureIndex
      ) {
        status = {
          ...status,
          state: 'disconnected',
          connected: false,
          lastError: 'Native companion pipe closed unexpectedly.',
        };
        throw new Error('Native companion pipe closed unexpectedly.');
      }
      return frames[Math.min(currentIdx, frames.length - 1)]!;
    }),
    click: vi.fn(async (p: Record<string, unknown>) => {
      recordedCommands.push({ cmd: 'click', params: p });
      return { ok: true };
    }),
    doubleClick: vi.fn(async () => ({ ok: true })),
    rightClick: vi.fn(async () => ({ ok: true })),
    moveMouse: vi.fn(async () => ({ ok: true })),
    drag: vi.fn(async () => ({ ok: true })),
    scroll: vi.fn(async () => ({ ok: true })),
    typeText: vi.fn(async (p: Record<string, unknown>) => {
      recordedCommands.push({ cmd: 'typeText', params: p });
      return { typedChars: String(p.text ?? '').length };
    }),
    pressKey: vi.fn(async (p: Record<string, unknown>) => {
      recordedCommands.push({ cmd: 'pressKey', params: p });
      return { ok: true };
    }),
    hotkey: vi.fn(async () => ({ ok: true })),
    releaseAll: vi.fn(async () => undefined),
    emergencyStop: vi.fn(async () => undefined),
  } as unknown as NativeCompanionBridge;

  return { bridge, recordedCommands };
}

describe('Visual Computer-Use Engine Integration', () => {
  beforeEach(async () => {
    await chrome.storage.local.clear();
    await saveSettings({
      ...structuredClone(DEFAULT_SETTINGS),
      ai: {
        ...DEFAULT_SETTINGS.ai,
        mode: 'cloud',
        cloud: {
          preset: 'google_gemini',
          endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai',
          model: 'gemini-2.5-flash',
          apiKey: 'AIza-test-key',
          temperature: 0.2,
          maxTokens: 2048,
          timeoutMs: 30000,
        },
      },
    });
    vi.mocked(chrome.tabs.query as unknown as () => Promise<chrome.tabs.Tab[]>).mockResolvedValue([
      { id: 101, url: 'https://example.com/search', title: 'Demo Visual Page', active: true } as chrome.tabs.Tab,
    ]);
    vi.mocked(chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>).mockResolvedValue({
      id: 101,
      url: 'https://example.com/search',
      title: 'Demo Visual Page',
      active: true,
      status: 'complete',
    } as chrome.tabs.Tab);
  });

  it('executes full visual computer-use loop with OS mouse/keyboard and visual verification', async () => {
    const { bridge, recordedCommands } = createConnectedBridgeMock({
      frames: [makeFrame('1'), makeFrame('2'), makeFrame('3'), makeFrame('4'), makeFrame('5')],
    });
    const aiClient = new AIClient();
    let callNum = 0;

    const aiReplies = [
      // 1. Plan
      JSON.stringify({
        objective: 'Search OpenAI docs visually',
        completionConditions: ['Search results for OpenAI docs visible on screen'],
        tasks: [
          {
            id: 'task-001',
            description: 'Click search bar and enter query',
            priority: 'high',
            dependencies: [],
            executionMethod: 'browser_action',
            completionCriteria: 'Query submitted and results visible',
          },
        ],
      }),
      // 2. Visual Step 1: click
      JSON.stringify({
        observation: 'Search input at top center',
        target: 'Search Box',
        action: 'click',
        location: { x: 640, y: 200 },
        reason: 'Focus visual search input',
        expectedResult: 'Cursor focuses search box',
      }),
      // 3. Visual Step 2: type
      JSON.stringify({
        observation: 'Search input focused',
        target: 'Search Box',
        action: 'type',
        text: 'OpenAI Vision',
        reason: 'Enter search text',
        expectedResult: 'Search box contains OpenAI Vision',
      }),
      // 4. Task complete
      JSON.stringify({
        observation: 'Search results visible on screen',
        target: 'Results list',
        action: 'complete',
        reason: 'Task criteria met on screen',
        expectedResult: 'Results displayed',
      }),
      // 5. Final visual verification
      JSON.stringify({
        objectiveCompleted: true,
        summary: 'Verified OpenAI Vision search results visible on screen.',
        expectedResults: ['Search results displayed'],
        actualResults: ['OpenAI Vision results visible in viewport'],
        evidence: ['OS click (1280, 400)', 'OS type', 'Results panel rendered'],
        remainingGaps: [],
      }),
    ];

    vi.spyOn(aiClient, 'complete').mockImplementation(async (params) => {
      const idx = callNum++;
      expect(params.messages[1]?.content).toEqual(expect.any(Array));
      return { content: aiReplies[idx]!, model: 'gemini-2.5-flash' };
    });

    const engine = new AutonomousExecutionEngine({
      geminiBridge: {} as GeminiWebBridge,
      tabController: new BrowserTabController(),
      aiClient,
      nativeBridge: bridge,
    });

    await engine.startTask({ objective: 'Search OpenAI docs visually' });

    await vi.waitFor(
      () => {
        expect(engine.getState()?.status).toBe('completed');
      },
      { timeout: 6000 }
    );

    const state = engine.getState()!;
    expect(state.executionMode).toBe('visual_computer_use');
    expect(state.finalStatus).toBe('COMPLETED');
    expect(state.visualActionCount).toBe(2);
    expect(recordedCommands[0]).toMatchObject({ cmd: 'click', params: { x: 1280, y: 400 } });
    expect(recordedCommands[1]).toMatchObject({ cmd: 'typeText', params: { text: 'OpenAI Vision' } });
  });

  it('pauses on masked credential input, types secret safely, and never stores secret in logs or state', async () => {
    const { bridge, recordedCommands } = createConnectedBridgeMock();
    const aiClient = new AIClient();
    let callNum = 0;
    const replies = [
      JSON.stringify({
        objective: 'Sign in cleanly',
        completionConditions: ['Signed in cleanly'],
        tasks: [
          {
            id: 'task-login',
            description: 'Authenticate user via masked password prompt',
            priority: 'high',
            dependencies: [],
            completionCriteria: 'Dashboard shown',
          },
        ],
      }),
      JSON.stringify({
        observation: 'Password field visible',
        target: 'Password input',
        action: 'ask_user',
        location: { x: 500, y: 350 },
        isCredentialField: true,
        credentialPromptLabel: 'Enter account password securely',
        reason: 'Login screen requires user password',
        expectedResult: 'User provides password cleanly',
      }),
      JSON.stringify({
        observation: 'User dashboard visible after login',
        target: 'Dashboard',
        action: 'complete',
        reason: 'Login completed',
        expectedResult: 'Logged in',
      }),
      JSON.stringify({
        objectiveCompleted: true,
        summary: 'Login completed securely.',
        expectedResults: ['Dashboard'],
        actualResults: ['Dashboard loaded'],
        evidence: ['Authenticated header'],
        remainingGaps: [],
      }),
    ];

    vi.spyOn(aiClient, 'complete').mockImplementation(async () => ({
      content: replies[callNum++]!,
      model: 'gemini-2.5-flash',
    }));

    const engine = new AutonomousExecutionEngine({
      geminiBridge: {} as GeminiWebBridge,
      tabController: new BrowserTabController(),
      aiClient,
      nativeBridge: bridge,
    });

    await engine.startTask({ objective: 'Sign in cleanly' });
    await vi.waitFor(() => {
      expect(engine.getState()?.status).toBe('waiting_user_input');
    });

    const waiting = engine.getState()!;
    expect(waiting.finalStatus).toBe('NEEDS_USER_INPUT');
    expect(waiting.pendingUserInput?.secret).toBe(true);

    const secret = 'SuperSecret!Pass#2026';
    await engine.submitUserInput({ value: secret, submitWithEnter: true });

    await vi.waitFor(() => {
      expect(engine.getState()?.status).toBe('completed');
    });

    const secretTypeCmd = recordedCommands.find((c) => c.cmd === 'typeText');
    expect(secretTypeCmd?.params).toMatchObject({ text: secret, secret: true });
    expect(JSON.stringify(engine.getState())).not.toContain(secret);
    const persistedLogs = await loadLocalAgentLogs();
    expect(JSON.stringify(persistedLogs)).not.toContain(secret);
  });

  it('refuses false visual execution when configured model is text-only and guides user cleanly', async () => {
    await saveSettings({
      ...structuredClone(DEFAULT_SETTINGS),
      ai: {
        ...DEFAULT_SETTINGS.ai,
        mode: 'local',
        local: {
          ...DEFAULT_SETTINGS.ai.local,
          model: 'qwen2.5-coder-7b-instruct',
        },
      },
    });
    const { bridge } = createConnectedBridgeMock();
    const aiClient = new AIClient();
    const completeSpy = vi.spyOn(aiClient, 'complete');

    const engine = new AutonomousExecutionEngine({
      geminiBridge: {} as GeminiWebBridge,
      tabController: new BrowserTabController(),
      aiClient,
      nativeBridge: bridge,
    });

    await engine.startTask({ objective: 'Click checkout button visually' });
    await vi.waitFor(() => {
      expect(engine.getState()?.status).toBe('waiting_user_input');
    });

    const state = engine.getState()!;
    expect(state.finalStatus).toBe('NEEDS_USER_INPUT');
    expect(state.visionCapability?.supportsVision).toBe(false);
    expect(state.blockerReason).toMatch(/text-only/i);
    expect(completeSpy).not.toHaveBeenCalled();
  });

  it('pauses cleanly and releases held keys when Native Companion disconnects mid-task', async () => {
    const { bridge } = createConnectedBridgeMock({ disconnectOnCaptureIndex: 2 });
    const aiClient = new AIClient();
    let callCount = 0;
    const replies = [
      JSON.stringify({
        objective: 'Navigate site',
        completionConditions: ['Navigated'],
        tasks: [
          {
            id: 't1',
            description: 'Open menu',
            priority: 'high',
            dependencies: [],
            completionCriteria: 'Menu open',
          },
        ],
      }),
      JSON.stringify({
        observation: 'Menu button visible at top left',
        target: 'Menu button',
        action: 'click',
        location: { x: 120, y: 120 },
        reason: 'Open navigation menu',
        expectedResult: 'Menu opens',
      }),
    ];
    vi.spyOn(aiClient, 'complete').mockImplementation(async () => ({
      content: replies[Math.min(callCount++, replies.length - 1)]!,
      model: 'gemini-2.5-flash',
    }));

    const engine = new AutonomousExecutionEngine({
      geminiBridge: {} as GeminiWebBridge,
      tabController: new BrowserTabController(),
      aiClient,
      nativeBridge: bridge,
    });

    await engine.startTask({ objective: 'Navigate site' });
    await vi.waitFor(() => {
      expect(engine.getState()?.status).toBe('waiting_user_input');
    });

    expect(engine.getState()?.finalStatus).toBe('NEEDS_USER_INPUT');
    expect(engine.getState()?.pendingUserInput?.kind).toBe('companion_setup');
    expect(bridge.releaseAll).toHaveBeenCalled();
  });

  it('throws honest VISION_ATTACHMENT_UNSUPPORTED when Gemini Web composer rejects screenshot paste', async () => {
    const doc = new DOMParser().parseFromString(
      `<!doctype html><html><body>
        <top-bar-actions><button aria-label="Google Account: User">U</button></top-bar-actions>
        <input-area-v2>
          <div class="ql-editor" role="textbox" contenteditable="true"></div>
          <button type="button" aria-label="Send message">Send</button>
        </input-area-v2>
      </body></html>`,
      'text/html'
    );
    const ctrl = createGeminiContentController(doc, 'https://gemini.google.com/app');
    const tinyJpegDataUrl = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP///w==';

    await expect(
      ctrl.sendPromptAndWait({
        prompt: 'Analyze screenshot',
        imageDataUrl: tinyJpegDataUrl,
        timeoutMs: 5000,
      })
    ).rejects.toThrow(/did not accept programmatic screenshot attachment/i);
  });

  it('renders viewport activity indicator glow states and cleans up on idle', () => {
    const doc = new DOMParser().parseFromString('<html><body></body></html>', 'text/html');
    const indicator = new ViewportActivityIndicator(doc);

    indicator.update({ status: 'active', phase: 'observing', label: 'Observing browser screen' });
    let overlay = doc.getElementById(VIEWPORT_OVERLAY_ID);
    expect(overlay?.getAttribute('data-phase')).toBe('observing');
    expect(overlay?.getAttribute('data-status')).toBe('active');

    indicator.update({ status: 'failed', phase: 'failed', label: 'Step failed' });
    overlay = doc.getElementById(VIEWPORT_OVERLAY_ID);
    expect(overlay?.getAttribute('data-status')).toBe('failed');

    indicator.update({ status: 'idle', phase: 'idle', label: '' });
    expect(doc.getElementById(VIEWPORT_OVERLAY_ID)).toBeNull();
  });
});
