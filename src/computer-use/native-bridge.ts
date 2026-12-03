import { NATIVE_HOST_NAME } from '@/shared/constants';
import { CodePilotError } from '@/shared/errors';
import type {
  CompanionConnectionState,
  NativeCompanionStatus,
  ScreenCaptureResult,
} from '@/shared/types';

export interface NativeMessagingPortLike {
  postMessage: (message: unknown) => void;
  disconnect: () => void;
  onMessage: {
    addListener: (cb: (msg: unknown) => void) => void;
  };
  onDisconnect: {
    addListener: (cb: () => void) => void;
  };
}

export type NativePortConnector = (hostName: string) => NativeMessagingPortLike;

interface CompanionResponseEnvelope<T = unknown> {
  ok: boolean;
  requestId?: string;
  data?: T;
  error?: {
    category?: string;
    code?: string;
    message?: string;
    recoverable?: boolean;
  };
}

interface PendingNativeRequest {
  command: string;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
}

export function classifyNativeDisconnectError(rawMessage: string | undefined): CompanionConnectionState {
  const msg = (rawMessage ?? '').toLowerCase();
  if (msg.includes('forbidden') || msg.includes('access')) {
    return 'permission_denied';
  }
  if (msg.includes('not found') || msg.includes('specified native messaging host')) {
    return 'not_installed';
  }
  if (msg.includes('screen_capture_unavailable') || msg.includes('capture')) {
    return 'screen_unavailable';
  }
  return rawMessage ? 'error' : 'disconnected';
}

export function buildNativeInstallerCommand(extensionId?: string): string {
  const idPart = extensionId ? ` -ExtensionId "${extensionId}"` : '';
  return `powershell -ExecutionPolicy Bypass -File native\\installer\\install-native-host.ps1${idPart}`;
}

export class NativeCompanionBridge {
  private port: NativeMessagingPortLike | null = null;
  private readonly pending = new Map<string, PendingNativeRequest>();
  private lastStatus: NativeCompanionStatus;
  private readonly portConnector: NativePortConnector;
  private readonly getExtensionId: () => string | undefined;

  constructor(options?: {
    portConnector?: NativePortConnector;
    getExtensionId?: () => string | undefined;
  }) {
    this.getExtensionId =
      options?.getExtensionId ??
      (() => (typeof chrome !== 'undefined' ? chrome.runtime?.id : undefined));
    this.portConnector =
      options?.portConnector ??
      ((hostName: string) => {
        if (typeof chrome === 'undefined' || typeof chrome.runtime?.connectNative !== 'function') {
          throw new CodePilotError(
            'VALIDATION',
            'NATIVE_MESSAGING_UNAVAILABLE',
            'chrome.runtime.connectNative is unavailable in this environment. Reload the unpacked extension in Chrome/Edge/Brave.',
            { recoverable: false }
          );
        }
        return chrome.runtime.connectNative(hostName);
      });

    const extId = this.getExtensionId();
    this.lastStatus = {
      state: 'disconnected',
      hostName: NATIVE_HOST_NAME,
      connected: false,
      extensionId: extId,
      lastCheckedAt: 0,
      installCommand: buildNativeInstallerCommand(extId),
    };
  }

  public getCachedStatus(): NativeCompanionStatus {
    return { ...this.lastStatus };
  }

  private rejectAllPending(err: CodePilotError): void {
    for (const [reqId, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(reqId);
    }
  }

  private ensureConnected(): NativeMessagingPortLike {
    if (this.port) return this.port;

    const port = this.portConnector(NATIVE_HOST_NAME);
    this.port = port;

    port.onMessage.addListener((rawMsg: unknown) => {
      if (typeof rawMsg !== 'object' || rawMsg === null) return;
      const msg = rawMsg as CompanionResponseEnvelope;
      const reqId = typeof msg.requestId === 'string' ? msg.requestId : '';
      const entry = this.pending.get(reqId);
      if (!entry) return;

      clearTimeout(entry.timer);
      this.pending.delete(reqId);

      if (msg.ok) {
        entry.resolve(msg.data);
      } else {
        const errCode = msg.error?.code ?? 'COMPANION_ERROR';
        const errMsg = msg.error?.message ?? `Native companion failed on "${entry.command}".`;
        if (errCode === 'SCREEN_CAPTURE_UNAVAILABLE') {
          this.lastStatus = {
            ...this.lastStatus,
            state: 'screen_unavailable',
            screenAvailable: false,
            lastError: errMsg,
            lastCheckedAt: Date.now(),
          };
        }
        entry.reject(
          new CodePilotError('VALIDATION', errCode, errMsg, {
            recoverable: msg.error?.recoverable ?? true,
          })
        );
      }
    });

    port.onDisconnect.addListener(() => {
      const runtimeError =
        typeof chrome !== 'undefined' ? chrome.runtime?.lastError?.message : undefined;
      const state = classifyNativeDisconnectError(runtimeError);
      const extId = this.getExtensionId();
      this.port = null;
      this.lastStatus = {
        ...this.lastStatus,
        state,
        connected: false,
        extensionId: extId,
        lastCheckedAt: Date.now(),
        lastError:
          runtimeError ??
          'Native Desktop Companion disconnected. Ensure install-native-host.ps1 registered this extension ID.',
        installCommand: buildNativeInstallerCommand(extId),
      };
      this.rejectAllPending(
        new CodePilotError(
          'VALIDATION',
          state === 'not_installed' ? 'NATIVE_HOST_NOT_INSTALLED' : 'NATIVE_HOST_DISCONNECTED',
          this.lastStatus.lastError ?? 'Native Desktop Companion disconnected.',
          { recoverable: state !== 'permission_denied' }
        )
      );
    });

    return port;
  }

  public disconnect(): void {
    const current = this.port;
    this.port = null;
    if (current) {
      try {
        current.disconnect();
      } catch {
        // Ignore disconnect errors on shutdown
      }
    }
    this.lastStatus = {
      ...this.lastStatus,
      connected: false,
      state: 'disconnected',
      lastCheckedAt: Date.now(),
    };
  }

  public async sendCommand<T = unknown>(
    command: string,
    params: Record<string, unknown> = {},
    options?: { timeoutMs?: number; retryOnDisconnect?: boolean }
  ): Promise<T> {
    const timeoutMs = Math.max(1000, Math.min(30000, options?.timeoutMs ?? 15000));
    const allowRetry = options?.retryOnDisconnect ?? command !== 'emergency_stop';

    const executeOnce = () =>
      new Promise<T>((resolve, reject) => {
        let port: NativeMessagingPortLike;
        try {
          port = this.ensureConnected();
        } catch (err) {
          reject(err);
          return;
        }

        const requestId = `nat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        const timer = setTimeout(() => {
          this.pending.delete(requestId);
          reject(
            new CodePilotError(
              'VALIDATION',
              'NATIVE_COMMAND_TIMEOUT',
              `Native companion timed out on command "${command}".`,
              { recoverable: true }
            )
          );
        }, timeoutMs);

        this.pending.set(requestId, {
          command,
          resolve: resolve as (val: unknown) => void,
          reject,
          timer,
        });

        try {
          port.postMessage({ requestId, command, params });
        } catch (err) {
          clearTimeout(timer);
          this.pending.delete(requestId);
          this.port = null;
          reject(
            new CodePilotError(
              'VALIDATION',
              'NATIVE_SEND_FAILED',
              err instanceof Error ? err.message : 'Failed to send message to native companion.',
              { cause: err, recoverable: true }
            )
          );
        }
      });

    try {
      return await executeOnce();
    } catch (err) {
      const code = err instanceof CodePilotError ? err.code : '';
      if (allowRetry && code === 'NATIVE_HOST_DISCONNECTED') {
        return await executeOnce();
      }
      throw err;
    }
  }

  public async checkStatus(options?: { verifyCapture?: boolean }): Promise<NativeCompanionStatus> {
    const extId = this.getExtensionId();
    const installCommand = buildNativeInstallerCommand(extId);

    try {
      const pingData = await this.sendCommand<{
        alive: boolean;
        version?: string;
        platform?: string;
        foregroundWindow?: { processName?: string; title?: string };
      }>('ping', {}, { timeoutMs: 4000, retryOnDisconnect: false });

      const caps = await this.sendCommand<{
        version?: string;
        os?: string;
        virtualDesktop?: { left: number; top: number; width: number; height: number };
        foregroundWindow?: { processName?: string };
      }>('get_capabilities', {}, { timeoutMs: 5000, retryOnDisconnect: false });

      let screenAvailable = true;
      let screenError: string | undefined;

      if (options?.verifyCapture) {
        try {
          await this.captureScreen({ scope: 'browser_window', maxWidth: 640, quality: 55 });
        } catch (capErr) {
          screenAvailable = false;
          screenError = capErr instanceof Error ? capErr.message : String(capErr);
        }
      }

      this.lastStatus = {
        state: screenAvailable ? 'connected' : 'screen_unavailable',
        hostName: NATIVE_HOST_NAME,
        connected: Boolean(pingData?.alive),
        version: caps.version ?? pingData.version,
        platform: pingData.platform ?? caps.os,
        dpiAwareness: 'Per-Monitor v2',
        extensionId: extId,
        browserProcess: caps.foregroundWindow?.processName ?? pingData.foregroundWindow?.processName,
        screenAvailable,
        virtualDesktop: caps.virtualDesktop,
        lastCheckedAt: Date.now(),
        lastError: screenError,
        installCommand,
      };
      return { ...this.lastStatus };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const code = err instanceof CodePilotError ? err.code : '';
      const inferredState: CompanionConnectionState =
        code === 'NATIVE_HOST_NOT_INSTALLED'
          ? 'not_installed'
          : classifyNativeDisconnectError(msg);
      this.lastStatus = {
        ...this.lastStatus,
        state: inferredState,
        connected: false,
        extensionId: extId,
        lastCheckedAt: Date.now(),
        lastError: msg,
        installCommand,
      };
      return { ...this.lastStatus };
    }
  }

  public async focusBrowserWindow(titleHint?: string): Promise<{
    focused: boolean;
    window?: ScreenCaptureResult['window'];
  }> {
    return this.sendCommand('focus_browser_window', titleHint ? { titleHint } : {}, {
      timeoutMs: 6000,
    });
  }

  public async captureScreen(params?: {
    scope?: 'browser_window' | 'desktop';
    maxWidth?: number;
    quality?: number;
    format?: 'jpeg' | 'png';
    titleHint?: string;
  }): Promise<ScreenCaptureResult> {
    const cap = await this.sendCommand<ScreenCaptureResult>('capture_screen', {
      scope: params?.scope ?? 'browser_window',
      maxWidth: params?.maxWidth ?? 1280,
      quality: params?.quality ?? 82,
      format: params?.format ?? 'jpeg',
      ...(params?.titleHint ? { titleHint: params.titleHint } : {}),
    });
    this.lastStatus = {
      ...this.lastStatus,
      state: 'connected',
      connected: true,
      screenAvailable: true,
      virtualDesktop: cap.virtualDesktop,
      browserProcess: cap.window?.processName ?? this.lastStatus.browserProcess,
      lastCheckedAt: Date.now(),
      lastError: undefined,
    };
    return cap;
  }

  public async moveMouse(params: {
    x: number;
    y: number;
    requireBrowserFocus?: boolean;
    targetWindowBounds?: { left: number; top: number; width: number; height: number };
  }): Promise<unknown> {
    return this.sendCommand('mouse_move', {
      x: params.x,
      y: params.y,
      requireBrowserFocus: params.requireBrowserFocus ?? true,
      ...(params.targetWindowBounds ? { targetWindowBounds: params.targetWindowBounds } : {}),
    });
  }

  public async click(params: {
    x: number;
    y: number;
    button?: 'left' | 'right' | 'middle';
    clicks?: 1 | 2;
    requireBrowserFocus?: boolean;
    targetWindowBounds?: { left: number; top: number; width: number; height: number };
  }): Promise<unknown> {
    const command =
      params.clicks === 2
        ? 'double_click'
        : params.button === 'right'
          ? 'right_click'
          : 'click';
    return this.sendCommand(command, {
      x: params.x,
      y: params.y,
      button: params.button ?? 'left',
      requireBrowserFocus: params.requireBrowserFocus ?? true,
      ...(params.targetWindowBounds ? { targetWindowBounds: params.targetWindowBounds } : {}),
    });
  }

  public async drag(params: {
    startX: number;
    startY: number;
    endX: number;
    endY: number;
    requireBrowserFocus?: boolean;
    targetWindowBounds?: { left: number; top: number; width: number; height: number };
  }): Promise<unknown> {
    return this.sendCommand('drag', {
      startX: params.startX,
      startY: params.startY,
      endX: params.endX,
      endY: params.endY,
      requireBrowserFocus: params.requireBrowserFocus ?? true,
      ...(params.targetWindowBounds ? { targetWindowBounds: params.targetWindowBounds } : {}),
    });
  }

  public async scroll(params: {
    x: number;
    y: number;
    deltaY: number;
    deltaX?: number;
    requireBrowserFocus?: boolean;
    targetWindowBounds?: { left: number; top: number; width: number; height: number };
  }): Promise<unknown> {
    return this.sendCommand('scroll', {
      x: params.x,
      y: params.y,
      deltaY: params.deltaY,
      deltaX: params.deltaX ?? 0,
      requireBrowserFocus: params.requireBrowserFocus ?? true,
      ...(params.targetWindowBounds ? { targetWindowBounds: params.targetWindowBounds } : {}),
    });
  }

  public async typeText(params: {
    text: string;
    charDelayMs?: number;
    requireBrowserFocus?: boolean;
    secret?: boolean;
  }): Promise<{ typedChars: number }> {
    return this.sendCommand('type_text', {
      text: params.text,
      charDelayMs: params.charDelayMs ?? 4,
      requireBrowserFocus: params.requireBrowserFocus ?? true,
      secret: Boolean(params.secret),
    });
  }

  public async pressKey(params: {
    key: string;
    modifiers?: Array<'ctrl' | 'alt' | 'shift' | 'meta'>;
    requireBrowserFocus?: boolean;
  }): Promise<unknown> {
    return this.sendCommand('press_key', {
      key: params.key,
      modifiers: params.modifiers ?? [],
      requireBrowserFocus: params.requireBrowserFocus ?? true,
    });
  }

  public async hotkey(params: {
    keys: string[];
    requireBrowserFocus?: boolean;
  }): Promise<unknown> {
    return this.sendCommand('hotkey', {
      keys: params.keys,
      requireBrowserFocus: params.requireBrowserFocus ?? true,
    });
  }

  public async releaseAll(): Promise<void> {
    try {
      await this.sendCommand('release_all', {}, { timeoutMs: 2500, retryOnDisconnect: false });
    } catch {
      // Best-effort key/button release
    }
  }

  public async emergencyStop(): Promise<void> {
    this.rejectAllPending(
      new CodePilotError('AGENT', 'EMERGENCY_STOP', 'Execution stopped immediately by user.', {
        recoverable: true,
      })
    );
    try {
      await this.sendCommand('emergency_stop', {}, { timeoutMs: 2500, retryOnDisconnect: false });
    } catch {
      // Ignore if host already disconnected
    }
  }
}
