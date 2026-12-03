import { describe, expect, it, vi } from 'vitest';
import {
  ComputerUseEngine,
  NativeCompanionBridge,
  classifyNativeDisconnectError,
  computeScreenChangeScore,
  isBlockedHotkeyCombo,
  mapVisualPointToScreen,
  parseVisualActionResponse,
  parseVisualVerificationResponse,
} from '@/computer-use';
import { assessVisionCapability, isVisionModelId } from '@/ai/vision-capability';
import { DEFAULT_SETTINGS } from '@/shared/constants';
import type { ScreenCaptureResult } from '@/shared/types';

function makeCapture(overrides?: Partial<ScreenCaptureResult>): ScreenCaptureResult {
  return {
    ok: true,
    scope: 'browser_window',
    mimeType: 'image/jpeg',
    dataUrl: 'data:image/jpeg;base64,' + 'A'.repeat(256),
    byteLength: 1024,
    imageWidth: 1280,
    imageHeight: 800,
    screenLeft: 0,
    screenTop: 0,
    screenWidth: 2560,
    screenHeight: 1600,
    dpiScale: 2,
    virtualDesktop: { left: 0, top: 0, width: 2560, height: 1600 },
    window: {
      hwnd: 1001,
      title: 'Example App - Google Chrome',
      processName: 'chrome.exe',
      bounds: { left: 0, top: 0, right: 2560, bottom: 1600, width: 2560, height: 1600 },
      dpiScale: 2,
    },
    capturedAt: Date.now(),
    ...overrides,
  };
}

describe('Coordinate Mapping & Visual Frame Diff', () => {
  it('maps image-space coordinates accurately onto a 2560x1600 scaled Windows display', () => {
    const capture = makeCapture();
    const mapped = mapVisualPointToScreen({ x: 640, y: 400 }, capture, 'image');
    expect(mapped.x).toBe(1280);
    expect(mapped.y).toBe(800);
    expect(mapped.clamped).toBe(false);
  });

  it('supports normalized 0..1000 and 0..1 coordinates and offsets for secondary monitors', () => {
    const capture = makeCapture({
      screenLeft: 2560,
      screenTop: 0,
      screenWidth: 1920,
      screenHeight: 1080,
      imageWidth: 1280,
      imageHeight: 720,
    });

    const p1000 = mapVisualPointToScreen({ x: 500, y: 500 }, capture, 'normalized');
    expect(p1000.x).toBe(2560 + 960);
    expect(p1000.y).toBe(540);

    const pUnit = mapVisualPointToScreen({ x: 0.25, y: 0.5 }, capture, 'normalized');
    expect(pUnit.x).toBe(2560 + 480);
    expect(pUnit.y).toBe(540);
  });

  it('rejects wildly out-of-bounds visual coordinates instead of clicking outside desktop', () => {
    const capture = makeCapture();
    expect(() => mapVisualPointToScreen({ x: 4000, y: 200 }, capture, 'image')).toThrowError(
      /exceeds captured image bounds/i
    );
  });

  it('computes frame visual difference score accurately', () => {
    const a = 'data:image/jpeg;base64,' + 'A'.repeat(240);
    const b = 'data:image/jpeg;base64,' + 'A'.repeat(240);
    const c = 'data:image/jpeg;base64,' + 'B'.repeat(240);
    expect(computeScreenChangeScore(a, b)).toBe(0);
    expect(computeScreenChangeScore(a, c)).toBeGreaterThan(0.5);
  });
});

describe('Vision Capability Detection & Parsers', () => {
  it('identifies multimodal vision models vs text-only models accurately', () => {
    expect(isVisionModelId('gemini-2.5-flash')).toBe(true);
    expect(isVisionModelId('gpt-4o-mini')).toBe(true);
    expect(isVisionModelId('qwen2.5-vl-7b-instruct')).toBe(true);
    expect(isVisionModelId('qwen2.5-coder-7b-instruct')).toBe(false);
    expect(isVisionModelId('llama-3.3-70b-versatile')).toBe(false);

    const textOnlyCheck = assessVisionCapability({
      ...DEFAULT_SETTINGS.ai,
      mode: 'local',
      local: {
        ...DEFAULT_SETTINGS.ai.local,
        model: 'qwen2.5-coder-7b-instruct',
      },
    });
    expect(textOnlyCheck.supportsVision).toBe(false);
    expect(textOnlyCheck.recommendedModel).toMatch(/vl/i);
  });

  it('parses structured visual action and enforces non-empty gaps for visual verification', () => {
    const action = parseVisualActionResponse(
      `Here is the next step:
      \`\`\`json
      {
        "observation": "Login page rendered with Email and Password inputs",
        "target": "Password field",
        "action": "ask_user",
        "location": { "x": 520, "y": 310 },
        "isCredentialField": true,
        "credentialPromptLabel": "Enter password securely",
        "reason": "Password must be entered via masked user input",
        "expectedResult": "Password field filled securely"
      }
      \`\`\``
    );
    expect(action.action).toBe('ask_user');
    expect(action.isCredentialField).toBe(true);
    expect(action.location).toEqual({ x: 520, y: 310 });

    const incompleteVerify = parseVisualVerificationResponse(
      JSON.stringify({
        objectiveCompleted: true,
        summary: 'Nearly done',
        expectedResults: ['Confirmation badge visible'],
        actualResults: ['Form still empty'],
        evidence: [],
        remainingGaps: ['Confirmation badge not found on screen'],
      })
    );
    expect(incompleteVerify.objectiveCompleted).toBe(false);
    expect(incompleteVerify.remainingGaps).toHaveLength(1);
  });
});

describe('Native Companion Bridge & ComputerUseEngine Security', () => {
  it('classifies native messaging errors and handles request correlation + emergency stop', async () => {
    expect(classifyNativeDisconnectError('Specified native messaging host not found.')).toBe(
      'not_installed'
    );
    expect(classifyNativeDisconnectError('Access to the specified native messaging host is forbidden.')).toBe(
      'permission_denied'
    );

    const messageListeners: Array<(msg: unknown) => void> = [];
    const disconnectListeners: Array<() => void> = [];
    const posted: Array<Record<string, unknown>> = [];

    const bridge = new NativeCompanionBridge({
      getExtensionId: () => 'abcdefghijklmnop',
      portConnector: () => ({
        postMessage: (raw) => {
          const msg = raw as { requestId: string; command: string };
          posted.push(msg as unknown as Record<string, unknown>);
          setTimeout(() => {
            if (msg.command === 'ping') {
              messageListeners.forEach((cb) =>
                cb({
                  ok: true,
                  requestId: msg.requestId,
                  data: { alive: true, version: '3.0.0', platform: 'Windows' },
                })
              );
            } else if (msg.command === 'get_capabilities') {
              messageListeners.forEach((cb) =>
                cb({
                  ok: true,
                  requestId: msg.requestId,
                  data: {
                    version: '3.0.0',
                    virtualDesktop: { left: 0, top: 0, width: 2560, height: 1600 },
                  },
                })
              );
            } else if (msg.command === 'emergency_stop') {
              messageListeners.forEach((cb) =>
                cb({ ok: true, requestId: msg.requestId, data: { stopped: true } })
              );
            }
          }, 5);
        },
        disconnect: vi.fn(),
        onMessage: { addListener: (cb) => messageListeners.push(cb) },
        onDisconnect: { addListener: (cb) => disconnectListeners.push(cb) },
      }),
    });

    const status = await bridge.checkStatus();
    expect(status.connected).toBe(true);
    expect(status.version).toBe('3.0.0');
    expect(status.installCommand).toContain('abcdefghijklmnop');

    await bridge.emergencyStop();
    expect(posted.some((m) => m.command === 'emergency_stop')).toBe(true);
  });

  it('blocks disruptive hotkeys and raw AI credential typing while masking secret entry', async () => {
    expect(isBlockedHotkeyCombo(['alt'], 'F4')).toBe(true);
    expect(isBlockedHotkeyCombo(['ctrl'], 'l')).toBe(false);

    const typedCalls: Array<Record<string, unknown>> = [];
    const bridgeMock = {
      focusBrowserWindow: vi.fn(async () => ({ focused: true })),
      click: vi.fn(async () => ({ ok: true })),
      typeText: vi.fn(async (params: Record<string, unknown>) => {
        typedCalls.push(params);
        return { typedChars: String(params.text ?? '').length };
      }),
      pressKey: vi.fn(async () => ({ ok: true })),
      captureScreen: vi.fn(async () => makeCapture()),
    } as unknown as NativeCompanionBridge;

    const engine = new ComputerUseEngine(bridgeMock);
    const capture = makeCapture();

    await expect(
      engine.executeVisualAction({
        action: {
          actionId: 'va-1',
          taskId: 't1',
          observation: 'Password box',
          target: 'Password',
          action: 'type',
          text: 'do-not-auto-type',
          isCredentialField: true,
          reason: 'Type password',
          expectedResult: 'Password typed',
        },
        capture,
        sleepFn: async () => undefined,
      })
    ).rejects.toThrow(/masked user prompt/i);

    const secretOutcome = await engine.executeMaskedSecretEntry({
      secretValue: 'TopSecretPassword#99',
      capture,
      targetLocation: { x: 400, y: 300 },
      submitWithEnter: false,
    });
    expect(secretOutcome.ok).toBe(true);
    expect(typedCalls[0]).toMatchObject({ text: 'TopSecretPassword#99', secret: true });
    expect(JSON.stringify(secretOutcome)).not.toContain('TopSecretPassword#99');
  });
});
