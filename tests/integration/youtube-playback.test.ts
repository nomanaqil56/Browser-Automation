import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AutonomousExecutionEngine } from '@/agent/execution-engine';
import { buildTaskSpecificVerdict } from '@/agent/final-response-generator';
import { createExecutionEvent, mapEventToViewportIndicator } from '@/agent/event-stream';
import { AIClient } from '@/ai/ai-client';
import { BrowserTabController } from '@/browser/tab-controller';
import { mapVisualPointToScreen } from '@/computer-use';
import type { NativeCompanionBridge } from '@/computer-use';
import type { GeminiWebBridge } from '@/gemini/gemini-bridge';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import type {
  NativeCompanionStatus,
  PageObservation,
  ScreenCaptureResult,
} from '@/shared/types';
import { saveSettings } from '@/storage/settings';

function makeScaledCapture(tag: string, title = 'YouTube - Google Chrome'): ScreenCaptureResult {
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
    sidePanelWidthPx: 720,
    safeMaxScreenX: 1836,
    virtualDesktop: { left: 0, top: 0, width: 2560, height: 1600 },
    window: {
      hwnd: 8888,
      title,
      processName: 'chrome.exe',
      bounds: { left: 0, top: 0, right: 2560, bottom: 1600, width: 2560, height: 1600 },
      dpiScale: 2,
    },
    capturedAt: Date.now(),
  };
}

function makeCompanionMock() {
  let frame = 0;
  const frames = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'].map((t) => makeScaledCapture(t));
  const osCalls: Array<{ cmd: string; payload: unknown }> = [];
  const status: NativeCompanionStatus = {
    state: 'connected',
    hostName: 'com.browserautomation.companion',
    connected: true,
    version: '3.0.0',
    platform: 'Windows',
    dpiAwareness: 'Per-Monitor v2',
    extensionId: 'test-ext',
    browserProcess: 'chrome.exe',
    screenAvailable: true,
    virtualDesktop: { left: 0, top: 0, width: 2560, height: 1600 },
    lastCheckedAt: Date.now(),
  };

  return {
    osCalls,
    bridge: {
      getCachedStatus: () => ({ ...status }),
      checkStatus: vi.fn(async () => ({ ...status })),
      focusBrowserWindow: vi.fn(async () => ({ focused: true })),
      captureScreen: vi.fn(async () => frames[Math.min(frame++, frames.length - 1)]!),
      click: vi.fn(async (p) => {
        osCalls.push({ cmd: 'click', payload: p });
        return { ok: true };
      }),
      typeText: vi.fn(async (p) => {
        osCalls.push({ cmd: 'typeText', payload: p });
        return { typedChars: String(p.text ?? '').length };
      }),
      pressKey: vi.fn(async (p) => {
        osCalls.push({ cmd: 'pressKey', payload: p });
        return { ok: true };
      }),
      releaseAll: vi.fn(async () => undefined),
      emergencyStop: vi.fn(async () => undefined),
    } as unknown as NativeCompanionBridge,
  };
}

describe('Side-by-Side Sync, YouTube Playback Verification & Tailored Final Verdicts', () => {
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
          apiKey: 'AIza-test',
          temperature: 0.2,
          maxTokens: 2048,
          timeoutMs: 30000,
        },
      },
      agent: {
        ...DEFAULT_SETTINGS.agent,
        requireApprovalForNavigation: false,
      },
    });
  });

  it('excludes docked Side Panel coordinates from clickable visual viewport bounds', () => {
    const cap = makeScaledCapture('X');
    // Inside left webpage viewport (x=640 in 1280px image -> physical x=1280 <= safeMaxScreenX 1836)
    expect(mapVisualPointToScreen({ x: 640, y: 400 }, cap, 'image')).toMatchObject({ x: 1280, y: 800 });
    // Inside right docked Side Panel (x=1150 in 1280px image -> physical x=2300 > 1836)
    expect(() => mapVisualPointToScreen({ x: 1150, y: 400 }, cap, 'image')).toThrowError(
      /docked Agent Side Panel/i
    );
  });

  it('synchronizes ExecutionEvents directly to browser ViewportActivityIndicator states', () => {
    const evt1 = createExecutionEvent({ type: 'tab_created', text: 'Opening YouTube in a new tab...' });
    expect(mapEventToViewportIndicator(evt1)).toMatchObject({
      status: 'active',
      phase: 'navigating',
      label: 'Opening YouTube in a new tab...',
    });
    const evt2 = createExecutionEvent({ type: 'verification_started', text: 'Verifying playback...' });
    expect(mapEventToViewportIndicator(evt2)).toMatchObject({
      status: 'active',
      phase: 'verifying',
      label: 'Verifying playback...',
    });
    const evt3 = createExecutionEvent({ type: 'task_completed', text: 'Opened YouTube and verified playback.' });
    expect(mapEventToViewportIndicator(evt3)).toMatchObject({
      status: 'completed',
      phase: 'completed',
    });
  });

  it(
    'executes YouTube workflow with new tab creation, OS search/select, real playback time advance verification, and tailored verdict',
    async () => {
    const { bridge, osCalls } = makeCompanionMock();
    const tabController = new BrowserTabController();

    let tabUrl = 'http://127.0.0.1:4100/home';
    let playbackSample = 0;

    vi.spyOn(tabController, 'activateBrowserWindowForExecution').mockResolvedValue({
      windowId: 1,
      tabId: 101,
    });
    vi.spyOn(tabController, 'measureSidePanelInsetPx').mockResolvedValue(720);
    vi.spyOn(tabController, 'executeAction').mockImplementation(async ({ action }) => {
      if (action.type === 'open_tab') {
        tabUrl = action.url ?? 'https://www.youtube.com';
        return {
          ok: true,
          actionType: 'open_tab',
          summary: `Opened new tab #202 at ${tabUrl}`,
          verifiedOutcome: true,
          stateChanged: true,
          data: { newTargetTabId: 202, windowId: 1, title: 'YouTube' },
          beforeUrl: '',
          afterUrl: tabUrl,
          timestamp: Date.now(),
        };
      }
      throw new Error(`Unexpected DOM action ${action.type}`);
    });
    vi.spyOn(tabController, 'observePage').mockImplementation(async (tabId) => {
      playbackSample += 1;
      const onWatch = osCalls.some((c) => c.cmd === 'click' && (c.payload as { y: number }).y === 640);
      return {
        tabId,
        url: onWatch ? 'https://www.youtube.com/watch?v=blender3d' : tabUrl,
        title: onWatch
          ? 'Blender 3D Modeling for Complete Beginners - YouTube'
          : 'YouTube',
        origin: 'https://www.youtube.com',
        timestamp: Date.now(),
        visibleTextSummary: onWatch
          ? 'Blender 3D Modeling for Complete Beginners'
          : 'YouTube Home Search',
        headings: ['Blender 3D Modeling for Complete Beginners'],
        interactiveElements: [],
        alertsOrErrors: [],
        platform: 'generic',
        isAssessmentRestricted: false,
        assessmentIndicators: [],
        media: onWatch
          ? {
              hasMedia: true,
              playing: true,
              paused: false,
              ended: false,
              currentTime: playbackSample * 1.2,
              duration: 620,
              readyState: 4,
              title: 'Blender 3D Modeling for Complete Beginners',
              controlState: 'playing',
            }
          : null,
        domSignature: `sig-${playbackSample}`,
      } as PageObservation;
    });

    vi.mocked(chrome.tabs.get as unknown as (id: number) => Promise<chrome.tabs.Tab>).mockImplementation(
      async (id) =>
        ({
          id,
          url: id === 202 ? 'https://www.youtube.com/watch?v=blender3d' : tabUrl,
          title: 'YouTube',
          active: true,
          windowId: 1,
          status: 'complete',
        }) as chrome.tabs.Tab
    );

    const aiClient = new AIClient();
    let aiTurn = 0;
    const scriptedReplies = [
      // 1. Plan
      JSON.stringify({
        objective:
          'Open a new tab, go to YouTube, search for a video about Blender 3D modeling, select a relevant video, and play it.',
        completionConditions: ['YouTube opened in new tab', 'Searched Blender 3D modeling', 'Video playing'],
        tasks: [
          {
            id: 'task-yt-1',
            description: 'Open YouTube in a new tab',
            priority: 'high',
            dependencies: [],
            executionMethod: 'browser_action',
            completionCriteria: 'YouTube loaded in new tab',
          },
          {
            id: 'task-yt-2',
            description: 'Search for Blender 3D modeling and play a relevant video',
            priority: 'high',
            dependencies: ['task-yt-1'],
            executionMethod: 'browser_action',
            completionCriteria: 'Video playback advancing cleanly',
          },
        ],
      }),
      // 2. Step task-yt-1: open_tab
      JSON.stringify({
        observation: 'Browser open',
        target: 'New browser tab',
        action: 'open_tab',
        url: 'https://www.youtube.com',
        reason: 'Open YouTube beside the agent panel',
        expectedResult: 'YouTube loads in a new tab',
      }),
      // 3. Complete task-yt-1
      JSON.stringify({
        observation: 'YouTube homepage visible',
        target: 'YouTube homepage',
        action: 'complete',
        reason: 'YouTube opened cleanly in new tab',
        expectedResult: 'Ready to search',
      }),
      // 4. Step task-yt-2: type query
      JSON.stringify({
        observation: 'Search bar visible on YouTube',
        target: 'YouTube search box',
        action: 'type',
        location: { x: 480, y: 80 },
        text: 'Blender 3D modeling',
        reason: 'Search YouTube for Blender 3D modeling',
        expectedResult: 'Query typed in search box',
      }),
      // 5. Submit Enter
      JSON.stringify({
        observation: 'Query typed',
        target: 'Search input',
        action: 'press_key',
        key: 'Enter',
        reason: 'Submit YouTube search',
        expectedResult: 'Search results appear',
      }),
      // 6. Click relevant video result
      JSON.stringify({
        observation: 'Search results list Blender 3D Modeling for Complete Beginners',
        target: 'Blender 3D Modeling for Complete Beginners',
        action: 'click',
        location: { x: 420, y: 320 },
        reason: 'Select most relevant Blender tutorial video',
        expectedResult: 'Watch page opens and starts playing',
      }),
      // 7. Complete task-yt-2
      JSON.stringify({
        observation: 'Watch page active with Pause button visible',
        target: 'Video player',
        action: 'complete',
        reason: 'Video selected and playing',
        expectedResult: 'Playback active',
      }),
      // 8. Final verification response
      JSON.stringify({
        objectiveCompleted: true,
        summary:
          'Opened YouTube in a new tab, searched for "Blender 3D modeling", selected "Blender 3D Modeling for Complete Beginners", and confirmed that playback started.',
        expectedResults: ['YouTube playing Blender tutorial'],
        actualResults: ['Blender 3D Modeling for Complete Beginners playing smoothly'],
        evidence: ['Video currentTime advancing', 'Pause control visible'],
        remainingGaps: [],
      }),
    ];

    vi.spyOn(aiClient, 'complete').mockImplementation(async () => ({
      content: scriptedReplies[Math.min(aiTurn++, scriptedReplies.length - 1)]!,
      model: 'gemini-2.5-flash',
    }));

    const engine = new AutonomousExecutionEngine({
      geminiBridge: {} as GeminiWebBridge,
      tabController,
      aiClient,
      nativeBridge: bridge,
    });

    await engine.startTask({
      objective:
        'Open a new tab, go to YouTube, search for a video about Blender 3D modeling, select a relevant video, and play it.',
    });

    await vi.waitFor(
      () => {
        const s = engine.getState();
        if (s?.status === 'paused' || s?.status === 'failed') {
          throw new Error(`Paused/Failed early: status=${s.status}, blocker=${s.blockerReason}, events=${(s.events ?? []).map((e) => e.text).join(' | ')}`);
        }
        expect(s?.status).toBe('completed');
      },
      { timeout: 6000 }
    );

    const state = engine.getState()!;
    expect(state.targetTabId).toBe(202);
    expect(state.executionMode).toBe('visual_computer_use');
    expect(state.finalVerification?.mediaVerified).toBe(true);
    expect(state.finalSummary).toContain('Blender 3D Modeling for Complete Beginners');
    expect(state.finalSummary).toContain('playback started');

    const eventTypes = (state.events ?? []).map((e) => e.type);
    expect(eventTypes).toContain('tab_created');
    expect(eventTypes).toContain('keyboard_action_started');
    expect(eventTypes).toContain('mouse_action_started');
    expect(eventTypes).toContain('verification_started');
    expect(eventTypes).toContain('task_completed');

    expect(osCalls.some((c) => c.cmd === 'typeText')).toBe(true);
    expect(osCalls.some((c) => c.cmd === 'pressKey')).toBe(true);
    expect(osCalls.some((c) => c.cmd === 'click')).toBe(true);
  },
    12000
  );

  it('rejects false completion when video player remains paused and generates task-specific verdicts across intents', async () => {
    const simpleNav = buildTaskSpecificVerdict({
      objective: 'Open GitHub.',
      completed: true,
      aiSummary: 'Task completed successfully.',
      observation: {
        tabId: 1,
        url: 'https://github.com',
        title: 'GitHub',
        origin: 'https://github.com',
        timestamp: Date.now(),
        visibleTextSummary: '',
        headings: [],
        interactiveElements: [],
        alertsOrErrors: [],
        platform: 'generic',
        isAssessmentRestricted: false,
        assessmentIndicators: [],
        domSignature: '1',
      },
    });
    expect(simpleNav.verdictStyle).toBe('concise');
    expect(simpleNav.summary).toBe('GitHub is now open in the browser.');

    const failedPlayback = buildTaskSpecificVerdict({
      objective: 'Play a video.',
      completed: false,
      aiSummary: 'Task completed successfully.',
      blockerReason: 'the video player remained paused',
      observation: {
        tabId: 2,
        url: 'https://www.youtube.com/watch?v=123',
        title: 'Blender Sculpting Intro - YouTube',
        origin: 'https://www.youtube.com',
        timestamp: Date.now(),
        visibleTextSummary: '',
        headings: [],
        interactiveElements: [],
        alertsOrErrors: [],
        platform: 'generic',
        isAssessmentRestricted: false,
        assessmentIndicators: [],
        media: {
          hasMedia: true,
          playing: false,
          paused: true,
          ended: false,
          currentTime: 0,
          duration: 300,
          readyState: 2,
          title: 'Blender Sculpting Intro',
          controlState: 'paused',
        },
        domSignature: '2',
      },
    });
    expect(failedPlayback.verdictStyle).toBe('failure');
    expect(failedPlayback.summary).toMatch(/did not start/i);
    expect(failedPlayback.summary).toContain('Blender Sculpting Intro');
  });
});
