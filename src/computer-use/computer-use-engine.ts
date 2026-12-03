import { CodePilotError } from '@/shared/errors';
import type { ScreenCaptureResult, VisualProposedAction } from '@/shared/types';
import {
  buildTargetWindowBounds,
  computeScreenChangeScore,
  mapVisualPointToScreen,
  type MappedScreenPoint,
} from './coordinate-mapper';
import type { NativeCompanionBridge } from './native-bridge';

const BLOCKED_MODIFIER_KEY_COMBOS: readonly string[] = [
  'alt+f4',
  'ctrl+alt+delete',
  'ctrl+shift+escape',
  'meta+l',
  'meta+r',
  'alt+tab',
];

export interface VisualActionExecutionOutcome {
  ok: boolean;
  action: VisualProposedAction;
  beforeCapture: ScreenCaptureResult;
  afterCapture: ScreenCaptureResult;
  mappedPoint?: MappedScreenPoint;
  mappedEndPoint?: MappedScreenPoint;
  screenChanged: boolean;
  changeScore: number;
  message: string;
  errorCode?: string;
}

export function isBlockedHotkeyCombo(modifiers: string[] = [], key = ''): boolean {
  const normalizedMods = modifiers
    .map((m) => m.trim().toLowerCase())
    .sort();
  const normalizedKey = key.trim().toLowerCase();
  if (!normalizedKey) return false;
  const combo = [...normalizedMods, normalizedKey].join('+');
  if (BLOCKED_MODIFIER_KEY_COMBOS.includes(combo)) return true;
  if (normalizedMods.includes('alt') && normalizedKey === 'f4') return true;
  return false;
}

export class ComputerUseEngine {
  private readonly bridge: NativeCompanionBridge;

  constructor(bridge: NativeCompanionBridge) {
    this.bridge = bridge;
  }

  public async captureObservation(options?: {
    titleHint?: string;
    fastMode?: boolean;
    focusFirst?: boolean;
    scope?: 'browser_window' | 'desktop';
    sidePanelWidthPx?: number;
  }): Promise<ScreenCaptureResult> {
    if (options?.focusFirst) {
      await this.bridge.focusBrowserWindow(options.titleHint);
    }
    const maxWidth = options?.fastMode ?? true ? 1280 : 1920;
    const quality = options?.fastMode ?? true ? 80 : 90;
    const cap = await this.bridge.captureScreen({
      scope: options?.scope ?? 'browser_window',
      maxWidth,
      quality,
      format: 'jpeg',
      titleHint: options?.titleHint,
    });
    const inset = Math.max(0, options?.sidePanelWidthPx ?? 0);
    if (inset >= 200 && inset <= cap.screenWidth * 0.48) {
      return {
        ...cap,
        sidePanelWidthPx: inset,
        safeMaxScreenX: cap.screenLeft + cap.screenWidth - inset - 4,
      };
    }
    return cap;
  }

  public async executeVisualAction(params: {
    action: VisualProposedAction;
    capture: ScreenCaptureResult;
    titleHint?: string;
    fastMode?: boolean;
    sleepFn?: (ms: number) => Promise<void>;
  }): Promise<VisualActionExecutionOutcome> {
    const sleep = params.sleepFn ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    const { action, capture } = params;
    const windowBounds = buildTargetWindowBounds(capture);
    const coordSpace = action.coordinateSpace ?? 'image';

    if (action.isCredentialField || /password|passcode|otp/i.test(action.target)) {
      if (action.action === 'type') {
        throw new CodePilotError(
          'AGENT',
          'CREDENTIAL_INPUT_REQUIRES_USER',
          'Password or credential entry must use the secure masked user prompt and cannot be auto-typed from AI output.',
          { recoverable: true }
        );
      }
    }

    let mappedPoint: MappedScreenPoint | undefined;
    let mappedEndPoint: MappedScreenPoint | undefined;

    await this.bridge.focusBrowserWindow(params.titleHint ?? capture.window?.title);

    switch (action.action) {
      case 'focus_window': {
        await this.bridge.focusBrowserWindow(params.titleHint ?? capture.window?.title);
        break;
      }

      case 'move_mouse': {
        if (!action.location) {
          throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'move_mouse requires a location.');
        }
        mappedPoint = mapVisualPointToScreen(action.location, capture, coordSpace);
        await this.bridge.moveMouse({
          x: mappedPoint.x,
          y: mappedPoint.y,
          requireBrowserFocus: true,
          targetWindowBounds: windowBounds,
        });
        break;
      }

      case 'click':
      case 'double_click':
      case 'right_click': {
        if (!action.location) {
          throw new CodePilotError('AGENT', 'ACTION_REJECTED', `${action.action} requires a location.`);
        }
        mappedPoint = mapVisualPointToScreen(action.location, capture, coordSpace);
        await this.bridge.click({
          x: mappedPoint.x,
          y: mappedPoint.y,
          button: action.action === 'right_click' ? 'right' : 'left',
          clicks: action.action === 'double_click' ? 2 : 1,
          requireBrowserFocus: true,
          targetWindowBounds: windowBounds,
        });
        break;
      }

      case 'drag': {
        if (!action.location || !action.endLocation) {
          throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'drag requires location and endLocation.');
        }
        mappedPoint = mapVisualPointToScreen(action.location, capture, coordSpace);
        mappedEndPoint = mapVisualPointToScreen(action.endLocation, capture, coordSpace);
        await this.bridge.drag({
          startX: mappedPoint.x,
          startY: mappedPoint.y,
          endX: mappedEndPoint.x,
          endY: mappedEndPoint.y,
          requireBrowserFocus: true,
          targetWindowBounds: windowBounds,
        });
        break;
      }

      case 'scroll': {
        const scrollPoint = action.location ?? {
          x: Math.round(capture.imageWidth / 2),
          y: Math.round(capture.imageHeight / 2),
        };
        mappedPoint = mapVisualPointToScreen(scrollPoint, capture, coordSpace);
        const amount = Math.max(120, Math.min(2000, action.scrollDelta ?? 480));
        const deltaY = action.scrollDirection === 'up' ? amount : -amount;
        await this.bridge.scroll({
          x: mappedPoint.x,
          y: mappedPoint.y,
          deltaY,
          requireBrowserFocus: true,
          targetWindowBounds: windowBounds,
        });
        break;
      }

      case 'type': {
        if (typeof action.text !== 'string') {
          throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'type action requires text.');
        }
        if (action.location) {
          mappedPoint = mapVisualPointToScreen(action.location, capture, coordSpace);
          await this.bridge.click({
            x: mappedPoint.x,
            y: mappedPoint.y,
            button: 'left',
            clicks: 1,
            requireBrowserFocus: true,
            targetWindowBounds: windowBounds,
          });
          await sleep(120);
        }
        await this.bridge.typeText({
          text: action.text,
          charDelayMs: params.fastMode ?? true ? 3 : 8,
          requireBrowserFocus: true,
        });
        break;
      }

      case 'press_key': {
        if (!action.key) {
          throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'press_key action requires key.');
        }
        if (isBlockedHotkeyCombo(action.modifiers, action.key)) {
          throw new CodePilotError(
            'AGENT',
            'BLOCKED_HOTKEY',
            `Blocked potentially disruptive key combination involving "${action.key}".`,
            { recoverable: true }
          );
        }
        await this.bridge.pressKey({
          key: action.key,
          modifiers: action.modifiers ?? [],
          requireBrowserFocus: true,
        });
        break;
      }

      case 'hotkey': {
        if (!action.key || !action.modifiers || action.modifiers.length === 0) {
          throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'hotkey action requires modifiers and key.');
        }
        if (isBlockedHotkeyCombo(action.modifiers, action.key)) {
          throw new CodePilotError(
            'AGENT',
            'BLOCKED_HOTKEY',
            `Blocked potentially disruptive OS hotkey "${[...action.modifiers, action.key].join('+')}".`,
            { recoverable: true }
          );
        }
        await this.bridge.hotkey({
          keys: [...action.modifiers, action.key],
          requireBrowserFocus: true,
        });
        break;
      }

      case 'wait': {
        await sleep(action.waitMs ?? 800);
        break;
      }

      default:
        throw new CodePilotError(
          'AGENT',
          'ACTION_REJECTED',
          `Control action "${action.action}" should be handled by orchestrator, not executed as OS input.`
        );
    }

    const settleMs =
      action.action === 'wait'
        ? 50
        : params.fastMode ?? true
          ? 240
          : 450;
    await sleep(settleMs);

    const afterCapture = await this.captureObservation({
      titleHint: params.titleHint ?? capture.window?.title,
      fastMode: params.fastMode,
      focusFirst: false,
      scope: capture.scope,
    });

    const changeScore = computeScreenChangeScore(capture.dataUrl, afterCapture.dataUrl);
    const screenChanged = changeScore >= 0.015;

    return {
      ok: true,
      action,
      beforeCapture: capture,
      afterCapture,
      mappedPoint,
      mappedEndPoint,
      screenChanged,
      changeScore,
      message: `Executed OS ${action.action} on "${action.target}"${
        mappedPoint ? ` at (${mappedPoint.x}, ${mappedPoint.y})` : ''
      }.`,
    };
  }

  /**
   * Executes a user-entered secret credential in memory only, without placing
   * the secret value in logs, session history, or return summaries.
   */
  public async executeMaskedSecretEntry(params: {
    secretValue: string;
    capture: ScreenCaptureResult;
    targetLocation?: { x: number; y: number };
    coordinateSpace?: 'image' | 'screen' | 'normalized';
    titleHint?: string;
    submitWithEnter?: boolean;
  }): Promise<{ ok: boolean; afterCapture: ScreenCaptureResult }> {
    const windowBounds = buildTargetWindowBounds(params.capture);
    await this.bridge.focusBrowserWindow(params.titleHint ?? params.capture.window?.title);

    if (params.targetLocation) {
      const mapped = mapVisualPointToScreen(
        params.targetLocation,
        params.capture,
        params.coordinateSpace ?? 'image'
      );
      await this.bridge.click({
        x: mapped.x,
        y: mapped.y,
        button: 'left',
        clicks: 1,
        requireBrowserFocus: true,
        targetWindowBounds: windowBounds,
      });
      await new Promise((resolve) => setTimeout(resolve, 120));
    }

    await this.bridge.typeText({
      text: params.secretValue,
      charDelayMs: 6,
      requireBrowserFocus: true,
      secret: true,
    });

    if (params.submitWithEnter) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await this.bridge.pressKey({
        key: 'Enter',
        requireBrowserFocus: true,
      });
    }

    await new Promise((resolve) => setTimeout(resolve, 350));
    const afterCapture = await this.captureObservation({
      titleHint: params.titleHint ?? params.capture.window?.title,
      fastMode: false,
      focusFirst: false,
      scope: params.capture.scope,
    });

    return { ok: true, afterCapture };
  }
}
