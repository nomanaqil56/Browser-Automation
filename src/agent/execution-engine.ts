import {
  createExecutionEvent,
  describeActionEventText,
  formatFriendlyHost,
  mapEventToViewportIndicator,
  type ExecutionEventInput,
} from '@/agent/event-stream';
import { buildTaskSpecificVerdict } from '@/agent/final-response-generator';
import { parseAgentMarkdown } from '@/agent/agent-md-parser';
import { isRestrictedBrowserUrl } from '@/background/permissions';
import { classifyActionCategory, validateActionPolicy } from '@/agent/action-validator';
import {
  getNextRunnableTask,
  isPlanComplete,
  replaceRemainingTasks,
  updateTaskInPlan,
  validatePlanDependencies,
} from '@/agent/planner';
import { buildRecoveryPlan, classifyFailure } from '@/agent/recovery-engine';
import { checkExecutionLimits, computeActionFingerprint, detectActionLoop } from '@/agent/safety-guardrails';
import { assessVisionCapability } from '@/ai/vision-capability';
import type { AIClient } from '@/ai/ai-client';
import type { BrowserTabController } from '@/browser/tab-controller';
import {
  buildVisualStepPromptText,
  buildVisualVerificationPromptText,
  ComputerUseEngine,
  computeVisualActionFingerprint,
  isHighRiskVisualAction,
  mapVisualToProposedAction,
  maskVisualActionForDisplay,
  NativeCompanionBridge,
  parseVisualActionResponse,
  parseVisualVerificationResponse,
} from '@/computer-use';
import { type GeminiWebBridge, isGeminiUrl } from '@/gemini/gemini-bridge';
import {
  buildFinalVerificationPrompt,
  buildNextActionPrompt,
  buildPlanningPrompt,
  buildVerificationReplanPrompt,
} from '@/gemini/gemini-prompts';
import {
  parseActionFromGeminiResponse,
  parsePlanFromGeminiResponse,
  parseVerificationFromGeminiResponse,
} from '@/gemini/gemini-response-parser';
import { extractJsonFromText } from '@/ai/response-parser';
import { MAX_AGENT_ACTIVITY_LOGS } from '@/shared/constants';
import { CodePilotError, serializeError } from '@/shared/errors';
import type {
  ActionExecutionResult,
  ActivityLogEntry,
  ActivityPhase,
  AgentInstructions,
  AIProviderMode,
  AutonomousSessionState,
  BrowserTabInfo,
  ExecutionCheckpoint,
  ExecutionPlan,
  ExtensionSettings,
  InsertCodeResult,
  NativeCompanionStatus,
  PageObservation,
  PendingProviderFallback,
  PendingUserInputRequest,
  ProposedAction,
  ScreenCaptureResult,
  TabObservationSummary,
  ViewportActivityIndicatorPayload,
} from '@/shared/types';
import {
  appendLocalAgentLog,
  archiveAutonomousSession,
  clearAutonomousState,
  loadAgentMarkdown,
  loadAutonomousState,
  saveAutonomousState,
} from '@/storage/agent-storage';
import { loadSettings } from '@/storage/settings';

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const KEEPALIVE_ALARM_NAME = 'browser-automation-keepalive';

export interface ExecutionEngineDeps {
  geminiBridge: GeminiWebBridge;
  tabController: BrowserTabController;
  aiClient: AIClient;
  nativeBridge?: NativeCompanionBridge;
  insertCodeViaMainWorld?: (tabId: number, code: string) => Promise<InsertCodeResult | null>;
  onStateChange?: (state: AutonomousSessionState) => void;
}

export class AutonomousExecutionEngine {
  private readonly deps: ExecutionEngineDeps;
  private readonly nativeBridge: NativeCompanionBridge;
  private readonly computerUse: ComputerUseEngine;
  private state: AutonomousSessionState | null = null;
  private loopRunning = false;
  private runAbortController: AbortController | null = null;
  private lastRecoveryFeedback: string | undefined;
  private lastFailureActionId = '';
  private lastVerificationGapSignature = '';
  private lastVisualCapture: ScreenCaptureResult | null = null;
  private visualStepHistory: string[] = [];
  private visualNoChangeStreak = 0;

  private async emitViewportActivity(
    payload: ViewportActivityIndicatorPayload,
    tabIdOverride?: number | null
  ): Promise<void> {
    if (!this.state && typeof tabIdOverride !== 'number') return;
    const tabId = tabIdOverride ?? this.state?.targetTabId;
    if (this.state) {
      this.state = {
        ...this.state,
        viewportActivity: payload,
      };
    }
    await this.deps.tabController.setViewportActivity(tabId, payload).catch(() => undefined);
  }

  private async emitExecutionEvent(
    input: ExecutionEventInput,
    options?: { syncViewport?: boolean; persist?: boolean }
  ): Promise<void> {
    if (!this.state) return;
    const evt = createExecutionEvent({
      ...input,
      tabId: input.tabId ?? this.state.targetTabId ?? undefined,
    });
    const nextEvents = [...(this.state.events ?? []), evt].slice(-60);
    this.state = {
      ...this.state,
      events: nextEvents,
      liveStatusText: evt.text,
      updatedAt: Date.now(),
    };
    if (options?.syncViewport !== false) {
      await this.emitViewportActivity(mapEventToViewportIndicator(evt), evt.tabId);
    }
    if (options?.persist !== false) {
      await this.persistState();
    }
  }

  private async verifyMediaPlaybackIfRequired(
    objective: string,
    currentObservation: PageObservation | null
  ): Promise<{ observation: PageObservation | null; playbackGap?: string }> {
    const wantsPlayback =
      /\b(play|playback)\b/i.test(objective) &&
      /\b(youtube|video|tutorial|media)\b/i.test(objective);
    if (!wantsPlayback || typeof this.state?.targetTabId !== 'number') {
      return { observation: currentObservation };
    }

    const targetTabId = this.state.targetTabId;
    const obs = await this.deps.tabController
      .observePage(
        targetTabId,
        this.state.parsedInstructions.aiCommunicationRules.maxContextChars
      )
      .catch(() => currentObservation);
    if (obs && this.state) {
      this.state = { ...this.state, lastObservation: obs };
    }
    if (!obs?.media?.hasMedia) {
      return {
        observation: obs,
        playbackGap: 'No active video player detected on the current page yet.',
      };
    }

    const firstTime = obs.media.currentTime;
    await new Promise((r) => setTimeout(r, 750));

    const refreshed = await this.deps.tabController
      .observePage(
        targetTabId,
        this.state.parsedInstructions.aiCommunicationRules.maxContextChars
      )
      .catch(() => obs);

    const mediaAfter = refreshed?.media;
    const isPlaying = Boolean(
      mediaAfter &&
        !mediaAfter.paused &&
        !mediaAfter.ended &&
        (mediaAfter.currentTime > firstTime + 0.05 || mediaAfter.playing)
    );

    if (refreshed && this.state) {
      this.state = { ...this.state, lastObservation: refreshed };
    }

    if (!isPlaying) {
      return {
        observation: refreshed ?? obs,
        playbackGap:
          'Video player is open, but playback has not started (player is still paused). Start playback and verify currentTime advances.',
      };
    }
    return { observation: refreshed ?? obs };
  }

  constructor(deps: ExecutionEngineDeps) {
    this.deps = deps;
    this.nativeBridge = deps.nativeBridge ?? new NativeCompanionBridge();
    this.computerUse = new ComputerUseEngine(this.nativeBridge);
  }

  public getState(): AutonomousSessionState | null {
    return this.state;
  }

  public async hydrateOrReconcile(): Promise<AutonomousSessionState | null> {
    if (this.state) return this.state;
    const saved = await loadAutonomousState();
    if (!saved) return null;

    if (
      saved.status === 'running' ||
      saved.status === 'planning' ||
      saved.status === 'recovering' ||
      saved.status === 'waiting_provider_fallback'
    ) {
      // Service worker restarted mid-execution: reconcile honestly and ask user before resuming
      let geminiMessage = '';
      try {
        const settings = await loadSettings();
        const mode = saved.activeReasoningMode ?? settings.ai.mode;
        if (mode === 'gemini_web') {
          const gStatus = await this.deps.geminiBridge.checkStatus(
            saved.geminiTabId ?? settings.ai.geminiWeb.preferredTabId
          );
          geminiMessage = gStatus.authenticated
            ? 'Gemini tab verified.'
            : `Gemini status: ${gStatus.errorMessage ?? gStatus.state}.`;
        }
      } catch {
        // Non-fatal during startup reconciliation
      }

      let reconciliationNote = '';
      if (typeof saved.targetTabId === 'number' && Array.isArray(saved.checkpoints) && saved.checkpoints.length > 0) {
        const lastCp = saved.checkpoints[saved.checkpoints.length - 1]!;
        try {
          const currentObs = await this.deps.tabController.observePage(
            saved.targetTabId,
            saved.parsedInstructions.aiCommunicationRules.maxContextChars
          );
          if (
            lastCp.outcome === 'pending' &&
            (currentObs.url !== lastCp.urlBefore || currentObs.domSignature !== lastCp.domSignatureBefore)
          ) {
            reconciliationNote = `Observed page change since checkpoint (${lastCp.actionType ?? 'step'} may have already taken effect). Inspect page state before retrying.`;
          } else if (lastCp.outcome === 'pending' && lastCp.consequential) {
            reconciliationNote = `Interrupted while consequential step (${lastCp.actionType ?? 'step'}) was in flight; state will be re-inspected on Resume before repeating.`;
          }
        } catch {
          // Target tab unavailable during startup
        }
      }

      const log: ActivityLogEntry = {
        id: makeId('actlog'),
        timestamp: Date.now(),
        phase: 'recovering',
        level: 'warn',
        title: 'Session restored after extension restart',
        detail: `Paused to verify page state before repeating potentially consequential steps. ${reconciliationNote} ${geminiMessage}`.trim(),
      };

      this.state = {
        ...saved,
        checkpoints: saved.checkpoints ?? [],
        pendingProviderFallback: null,
        status: 'paused_ambiguous',
        blockerReason:
          reconciliationNote ||
          'Extension restarted while a task was active. Inspect browser state and click Resume to continue safely.',
        recoveryNotes: reconciliationNote
          ? [...(saved.recoveryNotes ?? []), reconciliationNote].slice(-20)
          : (saved.recoveryNotes ?? []),
        activityLog: [...saved.activityLog, log].slice(-MAX_AGENT_ACTIVITY_LOGS),
        updatedAt: Date.now(),
      };
      await this.persistState();
    } else {
      this.state = saved;
    }

    return this.state;
  }

  private async logActivity(params: {
    phase: ActivityPhase;
    level: ActivityLogEntry['level'];
    title: string;
    detail?: string;
    taskId?: string;
    actionType?: ProposedAction['type'];
    settings?: ExtensionSettings;
  }): Promise<void> {
    if (!this.state) return;
    const entry: ActivityLogEntry = {
      id: makeId('log'),
      timestamp: Date.now(),
      phase: params.phase,
      level: params.level,
      title: params.title,
      detail: params.detail,
      taskId: params.taskId,
      actionType: params.actionType,
    };
    this.state = {
      ...this.state,
      activityLog: [...this.state.activityLog, entry].slice(-MAX_AGENT_ACTIVITY_LOGS),
      updatedAt: Date.now(),
    };
    if (params.settings?.agent.enableLocalLogging !== false) {
      await appendLocalAgentLog(entry);
    }
    await this.persistState();
  }

  private async persistState(): Promise<void> {
    if (!this.state) return;
    await saveAutonomousState(this.state);
    this.deps.onStateChange?.(this.state);
  }

  private scheduleKeepalive(active: boolean): void {
    if (typeof chrome === 'undefined' || !chrome.alarms) return;
    if (active) {
      try {
        // Chrome 120+ requires alarm periodInMinutes >= 0.5 (30 seconds)
        chrome.alarms.create(KEEPALIVE_ALARM_NAME, { periodInMinutes: 0.5 });
      } catch {
        // Ignore in test environments
      }
    } else {
      void chrome.alarms.clear(KEEPALIVE_ALARM_NAME).catch(() => undefined);
    }
  }

  private recordTabObservation(observation: PageObservation): Record<number, TabObservationSummary> {
    const existing = { ...(this.state?.tabObservations ?? {}) };
    existing[observation.tabId] = {
      tabId: observation.tabId,
      url: observation.url,
      title: observation.title,
      summary: observation.visibleTextSummary.slice(0, 600),
      capturedAt: Date.now(),
    };
    const entries = Object.values(existing)
      .sort((a, b) => b.capturedAt - a.capturedAt)
      .slice(0, 6);
    const bounded: Record<number, TabObservationSummary> = {};
    for (const item of entries) {
      bounded[item.tabId] = item;
    }
    return bounded;
  }

  private findConfiguredFallback(
    settings: ExtensionSettings,
    errorCode: string
  ): Omit<PendingProviderFallback, 'id' | 'createdAt' | 'reason'> | null {
    const fallbackEligibleErrors = new Set([
      'GEMINI_TAB_NOT_FOUND',
      'GEMINI_AUTH_REQUIRED',
      'GEMINI_AUTH_EXPIRED',
      'GEMINI_CAPTCHA_BLOCKED',
      'GEMINI_UI_CHANGED',
      'GEMINI_RATE_LIMITED',
      'GEMINI_TIMEOUT',
      'VISION_ATTACHMENT_UNSUPPORTED',
    ]);
    if (!fallbackEligibleErrors.has(errorCode)) return null;

    if (settings.ai.local.endpoint.trim() && settings.ai.local.model.trim()) {
      return {
        failedMode: 'gemini_web',
        suggestedMode: 'local',
        endpoint: settings.ai.local.endpoint.trim(),
        model: settings.ai.local.model.trim(),
        requiresDataDisclosure: false,
      };
    }

    if (
      settings.ai.cloud.endpoint.trim() &&
      settings.ai.cloud.model.trim() &&
      settings.ai.cloud.apiKey.trim()
    ) {
      return {
        failedMode: 'gemini_web',
        suggestedMode: 'cloud',
        endpoint: settings.ai.cloud.endpoint.trim(),
        model: settings.ai.cloud.model.trim(),
        requiresDataDisclosure: true,
      };
    }

    return null;
  }

  private async completeWithAiClient(
    settings: ExtensionSettings,
    mode: 'local' | 'cloud',
    prompt: string,
    imageDataUrl?: string
  ): Promise<string> {
    const userContent = imageDataUrl
      ? [
          { type: 'text' as const, text: prompt },
          {
            type: 'image_url' as const,
            image_url: {
              url: imageDataUrl,
              detail: (settings.agent.visualFastMode ? 'auto' : 'high') as 'auto' | 'high',
            },
          },
        ]
      : prompt;

    const aiRes = await this.deps.aiClient.complete({
      requestId: makeId('agent-ai'),
      aiSettings: {
        ...settings.ai,
        mode,
      },
      messages: [
        {
          role: 'system',
          content:
            'You are an autonomous browser agent planner and visual computer-use step reasoner. Always respond with valid JSON matching the requested schema.',
        },
        { role: 'user', content: userContent },
      ],
      stream: false,
      signal: this.runAbortController?.signal,
    });
    if (this.state) {
      this.state = { ...this.state, lastSuccessfulResponseAt: Date.now() };
    }
    return aiRes.content;
  }

  private async offerProviderFallback(
    settings: ExtensionSettings,
    err: CodePilotError
  ): Promise<'local' | 'cloud' | null> {
    if (!this.state) return null;
    const candidate = this.findConfiguredFallback(settings, err.code);
    if (!candidate) return null;

    const fallbackId = makeId('fallback');
    const prevStatus = this.state.status;
    this.state = {
      ...this.state,
      status: 'waiting_provider_fallback',
      pendingProviderFallback: {
        id: fallbackId,
        reason: err.message,
        ...candidate,
        createdAt: Date.now(),
      },
      updatedAt: Date.now(),
    };
    await this.logActivity({
      phase: 'waiting_approval',
      level: 'warn',
      title: `Gemini unavailable — awaiting fallback approval (${candidate.suggestedMode})`,
      detail: `${err.message} Configured fallback: ${candidate.suggestedMode === 'local' ? `Local AI (${candidate.model})` : `Cloud API (${candidate.model})`}.`,
      settings,
    });

    const approved = await this.waitForProviderFallbackResolution(fallbackId);
    if (!this.state) return null;
    if (!approved) {
      this.state = {
        ...this.state,
        pendingProviderFallback: null,
        status: this.state.status === 'stopped' ? 'stopped' : 'paused',
        blockerReason: err.message,
      };
      await this.persistState();
      return null;
    }

    this.state = {
      ...this.state,
      status: prevStatus === 'planning' ? 'planning' : 'running',
      pendingProviderFallback: null,
      activeReasoningMode: candidate.suggestedMode,
    };
    await this.logActivity({
      phase: 'connecting_gemini',
      level: 'info',
      title: `Switched session reasoning to ${candidate.suggestedMode} fallback`,
      detail: `Using ${candidate.model} @ ${candidate.endpoint}`,
      settings,
    });
    return candidate.suggestedMode;
  }

  private async requestReasoning(params: {
    prompt: string;
    imageDataUrl?: string;
    settings: ExtensionSettings;
    instructions: AgentInstructions;
    originForPreview: string;
    dataSummary: string[];
    startNewChat?: boolean;
  }): Promise<string> {
    if (!this.state) {
      throw new CodePilotError('AGENT', 'NO_ACTIVE_SESSION', 'No active execution session.');
    }

    const needsPreview =
      params.settings.ai.geminiWeb.sharingPolicy === 'ask_before_send' ||
      params.instructions.aiCommunicationRules.requirePreviewBeforeSend;

    const currentMode: AIProviderMode = this.state.activeReasoningMode ?? params.settings.ai.mode;

    if (currentMode === 'gemini_web' && needsPreview) {
      const previewId = makeId('preview');
      this.state = {
        ...this.state,
        status: 'waiting_context_preview',
        pendingContextPreview: {
          id: previewId,
          promptPreview: params.prompt,
          targetOrigin: params.originForPreview,
          dataSummary: params.imageDataUrl
            ? [...params.dataSummary, 'Attached sanitized browser window screenshot']
            : params.dataSummary,
          createdAt: Date.now(),
        },
        updatedAt: Date.now(),
      };
      await this.logActivity({
        phase: 'waiting_approval',
        level: 'info',
        title: 'Waiting for Gemini data-sharing approval',
        detail: 'Local privacy policy requires reviewing context before sending to Google Gemini.',
        settings: params.settings,
      });

      const approved = await this.waitForContextPreviewResolution(previewId);
      if (!approved) {
        throw new CodePilotError(
          'AGENT',
          'REQUEST_CANCELLED',
          'User declined sending context preview to Gemini.'
        );
      }
      if (this.state) {
        this.state = { ...this.state, status: 'running', pendingContextPreview: null };
        await this.persistState();
      }
    }

    this.state = {
      ...this.state,
      totalGeminiRequests: this.state.totalGeminiRequests + 1,
      updatedAt: Date.now(),
    };
    await this.persistState();

    if (currentMode === 'gemini_web') {
      const preferredTab =
        this.state.geminiTabId ?? params.settings.ai.geminiWeb.preferredTabId;
      try {
        const result = await this.deps.geminiBridge.sendPrompt({
          prompt: params.prompt,
          imageDataUrl: params.imageDataUrl,
          preferredTabId: preferredTab,
          startNewChat: params.startNewChat,
          timeoutMs: params.settings.ai.geminiWeb.responseTimeoutMs,
        });
        if (this.state) {
          this.state = {
            ...this.state,
            geminiTabId: result.tabId,
            lastSuccessfulResponseAt: Date.now(),
          };
        }
        return result.text;
      } catch (err) {
        const serialized = serializeError(err, 'GEMINI');
        const cpErr = new CodePilotError(
          serialized.category,
          serialized.code,
          serialized.message,
          { details: serialized.details, recoverable: serialized.recoverable, cause: err }
        );
        const approvedFallback = await this.offerProviderFallback(params.settings, cpErr);
        if (!approvedFallback) {
          throw cpErr;
        }
        return this.completeWithAiClient(
          params.settings,
          approvedFallback,
          params.prompt,
          params.imageDataUrl
        );
      }
    }

    // OpenAI-compatible multimodal AI provider (Google Gemini API, LM Studio VLM, or Cloud API)
    return this.completeWithAiClient(
      params.settings,
      currentMode === 'cloud' ? 'cloud' : 'local',
      params.prompt,
      params.imageDataUrl
    );
  }

  private contextPreviewResolver: ((approved: boolean) => void) | null = null;
  private approvalResolver: ((approved: boolean) => void) | null = null;
  private providerFallbackResolver: ((approved: boolean) => void) | null = null;

  private waitForProviderFallbackResolution(fallbackId: string): Promise<boolean> {
    return new Promise((resolve) => {
      const abortHandler = () => {
        if (this.state?.pendingProviderFallback?.id === fallbackId) {
          this.providerFallbackResolver = null;
          resolve(false);
        }
      };
      this.runAbortController?.signal.addEventListener('abort', abortHandler, { once: true });
      this.providerFallbackResolver = (approved: boolean) => {
        this.runAbortController?.signal.removeEventListener('abort', abortHandler);
        this.providerFallbackResolver = null;
        resolve(approved);
      };
    });
  }

  public async resolveProviderFallback(approved: boolean): Promise<AutonomousSessionState | null> {
    if (this.providerFallbackResolver) {
      this.providerFallbackResolver(approved);
    } else if (this.state?.status === 'waiting_provider_fallback') {
      const fallback = this.state.pendingProviderFallback;
      if (!approved || !fallback) {
        this.state = {
          ...this.state,
          pendingProviderFallback: null,
          status: 'paused',
          blockerReason: fallback?.reason ?? 'User declined switching to fallback AI provider.',
        };
        await this.persistState();
      } else {
        this.state = {
          ...this.state,
          pendingProviderFallback: null,
          activeReasoningMode: fallback.suggestedMode,
          status: this.state.plan ? 'running' : 'planning',
          blockerReason: undefined,
        };
        await this.persistState();
        await this.resume();
      }
    }
    return this.state;
  }

  private waitForContextPreviewResolution(previewId: string): Promise<boolean> {
    return new Promise((resolve) => {
      const abortHandler = () => {
        if (this.state?.pendingContextPreview?.id === previewId) {
          this.contextPreviewResolver = null;
          resolve(false);
        }
      };
      this.runAbortController?.signal.addEventListener('abort', abortHandler, { once: true });
      this.contextPreviewResolver = (approved: boolean) => {
        this.runAbortController?.signal.removeEventListener('abort', abortHandler);
        this.contextPreviewResolver = null;
        resolve(approved);
      };
    });
  }

  private waitForApprovalResolution(approvalId: string): Promise<boolean> {
    return new Promise((resolve) => {
      const abortHandler = () => {
        if (this.state?.pendingApproval?.id === approvalId) {
          this.approvalResolver = null;
          resolve(false);
        }
      };
      this.runAbortController?.signal.addEventListener('abort', abortHandler, { once: true });
      this.approvalResolver = (approved: boolean) => {
        this.runAbortController?.signal.removeEventListener('abort', abortHandler);
        this.approvalResolver = null;
        resolve(approved);
      };
    });
  }

  public async resolveContextPreview(approved: boolean): Promise<AutonomousSessionState | null> {
    if (this.contextPreviewResolver) {
      this.contextPreviewResolver(approved);
    } else if (this.state?.status === 'waiting_context_preview') {
      this.state = {
        ...this.state,
        pendingContextPreview: null,
        status: approved ? 'paused' : 'stopped',
        blockerReason: approved ? undefined : 'User declined Gemini data-sharing request.',
      };
      await this.persistState();
    }
    return this.state;
  }

  public async resolveApproval(approved: boolean): Promise<AutonomousSessionState | null> {
    if (this.approvalResolver) {
      this.approvalResolver(approved);
    } else if (this.state?.status === 'waiting_approval') {
      if (!approved) {
        this.state = {
          ...this.state,
          pendingApproval: null,
          status: 'paused',
          blockerReason: 'Proposed action was declined by user.',
        };
        await this.persistState();
      } else {
        // Rehydrate case where service worker slept during approval wait
        const pending = this.state.pendingApproval;
        this.state = {
          ...this.state,
          pendingApproval: null,
          status: 'running',
        };
        await this.persistState();
        if (pending) {
          void this.executeApprovedActionAndContinue(pending.action);
        }
      }
    }
    return this.state;
  }

  private async executeApprovedActionAndContinue(action: ProposedAction): Promise<void> {
    const settings = await loadSettings();
    this.runAbortController = new AbortController();
    this.loopRunning = true;
    this.scheduleKeepalive(true);
    try {
      const targetTabId = this.state?.targetTabId;
      if (typeof targetTabId === 'number' && this.state) {
        const cp: ExecutionCheckpoint = {
          checkpointId: makeId('cp'),
          timestamp: Date.now(),
          taskId: action.taskId,
          phase: 'executing_action',
          actionType: action.type,
          consequential: ['click', 'type', 'press_key', 'navigate', 'open_tab', 'close_tab', 'insert_code', 'select_option'].includes(
            action.type
          ),
          urlBefore: this.state.lastObservation?.url ?? '',
          domSignatureBefore: this.state.lastObservation?.domSignature ?? '',
          outcome: 'pending',
        };
        this.state = {
          ...this.state,
          checkpoints: [...(this.state.checkpoints ?? []), cp].slice(-50),
        };
        await this.persistState();

        const result = await this.deps.tabController.executeAction({
          tabId: targetTabId,
          action,
          insertCodeViaMainWorld: this.deps.insertCodeViaMainWorld,
          enableScreenshots: settings.agent.enableScreenshots,
        });
        await this.recordActionOutcome(action, result, settings, cp.checkpointId);
      }
      if (this.state?.executionMode === 'visual_computer_use') {
        await this.runVisualLoop();
      } else {
        await this.runLoop();
      }
    } catch (err) {
      await this.handleEngineError(err, settings);
    } finally {
      this.loopRunning = false;
      this.scheduleKeepalive(false);
    }
  }

  public async startTask(params: {
    objective: string;
    targetTabId?: number | null;
    geminiTabId?: number | null;
    startUrl?: string;
  }): Promise<AutonomousSessionState> {
    if (!params.objective.trim()) {
      throw new CodePilotError('VALIDATION', 'INVALID_OBJECTIVE', 'Task objective cannot be empty.');
    }

    if (this.loopRunning) {
      await this.emergencyStop('Superseded by new task request.');
    }

    const settings = await loadSettings();
    const agentMd = await loadAgentMarkdown();
    const parsedInstructions = parseAgentMarkdown(agentMd);

    let resolvedTargetTabId: number | null = null;
    try {
      const targetTab = await this.deps.tabController.resolveTargetTab(params.targetTabId);
      if (
        typeof targetTab.id === 'number' &&
        !isGeminiUrl(targetTab.url) &&
        !isRestrictedBrowserUrl(targetTab.url)
      ) {
        resolvedTargetTabId = targetTab.id;
      }
    } catch {
      resolvedTargetTabId = null;
    }

    let resolvedGeminiTabId = params.geminiTabId ?? settings.ai.geminiWeb.preferredTabId;
    if (settings.ai.mode === 'gemini_web') {
      const gStatus = await this.deps.geminiBridge.checkStatus(resolvedGeminiTabId);
      if (gStatus.tabId === null && settings.ai.geminiWeb.autoOpenTab) {
        const opened = await this.deps.geminiBridge.openOrFocusGeminiTab();
        resolvedGeminiTabId = opened.id ?? null;
      } else {
        resolvedGeminiTabId = gStatus.tabId;
      }
    }

    const sessionId = makeId('agent');
    const now = Date.now();
    this.lastRecoveryFeedback = undefined;
    this.lastFailureActionId = '';
    this.lastVerificationGapSignature = '';
    this.lastVisualCapture = null;
    this.visualStepHistory = [];
    this.visualNoChangeStreak = 0;
    this.runAbortController = new AbortController();

    this.state = {
      sessionId,
      objective: params.objective.trim(),
      status: 'planning',
      executionMode: settings.agent.executionMode,
      agentMdSource: agentMd,
      parsedInstructions,
      targetTabId: resolvedTargetTabId,
      geminiTabId: resolvedGeminiTabId,
      plan: null,
      currentTaskId: null,
      currentAction: null,
      pendingApproval: null,
      pendingUserInput: null,
      pendingContextPreview: null,
      pendingProviderFallback: null,
      activeReasoningMode: settings.ai.mode,
      activityLog: [],
      events: [],
      liveStatusText: 'Analyzing the current browser...',
      actionHistory: [],
      checkpoints: [],
      tabObservations: {},
      retryCounters: {},
      verificationAttempts: 0,
      totalActionsExecuted: 0,
      visualActionCount: 0,
      domFallbackUsed: false,
      totalGeminiRequests: 0,
      lastObservation: null,
      lastSuccessfulAction: null,
      recoveryNotes: [],
      createdAt: now,
      updatedAt: now,
      startedAt: now,
    };

    await this.emitExecutionEvent({
      type: 'task_started',
      text: 'Analyzing the current browser...',
      taskId: 'planning',
    });

    await this.logActivity({
      phase: 'understanding',
      level: 'info',
      title: 'Understanding instruction & reading agent.md',
      detail: `Objective: ${this.state.objective}`,
      settings,
    });

    if (params.startUrl) {
      const navAction: ProposedAction = {
        actionId: makeId('act'),
        taskId: 'task-000',
        type: typeof resolvedTargetTabId === 'number' ? 'navigate' : 'open_tab',
        rationale: 'Open user-requested target URL before planning.',
        url: params.startUrl,
        expectedOutcome: `Target URL ${params.startUrl} loads.`,
      };
      const decision = validateActionPolicy({
        rawAction: navAction,
        fallbackTaskId: 'task-000',
        currentObservation: null,
        instructions: parsedInstructions,
        settings,
        objective: this.state.objective,
      });
      if (!decision.requiresApproval) {
        if (typeof resolvedTargetTabId === 'number') {
          await this.deps.tabController.navigateTab(resolvedTargetTabId, params.startUrl);
        } else {
          const openedRes = await this.deps.tabController.executeAction({
            tabId: 0,
            action: navAction,
          });
          const dataObj = openedRes.data as { newTargetTabId?: number | null } | undefined;
          if (typeof dataObj?.newTargetTabId === 'number' && this.state) {
            this.state = { ...this.state, targetTabId: dataObj.newTargetTabId };
            await this.persistState();
          }
        }
      }
    }

    // Launch autonomous planning & continuous loop asynchronously so UI gets immediate session state
    void this.planAndRun(settings);
    return this.state;
  }

  private async prepareExecutionMode(settings: ExtensionSettings): Promise<boolean> {
    if (!this.state) return false;

    const activeMode = this.state.activeReasoningMode ?? settings.ai.mode;
    const effectiveAiSettings = { ...settings.ai, mode: activeMode };
    let discoveredModels: Awaited<ReturnType<AIClient['listModels']>> = [];
    if (activeMode === 'local' && !settings.ai.local.model.trim()) {
      try {
        const timeoutSignal =
          typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(1500)
            : undefined;
        discoveredModels = await this.deps.aiClient.listModels(effectiveAiSettings, timeoutSignal);
      } catch {
        discoveredModels = [];
      }
    }

    const visionCapability = assessVisionCapability(effectiveAiSettings, discoveredModels);
    let companionStatus: NativeCompanionStatus;

    if (settings.agent.executionMode === 'dom_fallback') {
      companionStatus = this.nativeBridge.getCachedStatus();
      this.state = {
        ...this.state,
        executionMode: 'dom_fallback',
        domFallbackUsed: true,
        companionStatus,
        visionCapability,
      };
      return true;
    }

    companionStatus = await this.nativeBridge.checkStatus({ verifyCapture: false });
    if (companionStatus.connected) {
      try {
        const probeCapture = await this.computerUse.captureObservation({
          titleHint: this.state.lastObservation?.title,
          fastMode: settings.agent.visualFastMode,
          focusFirst: false,
        });
        this.lastVisualCapture = probeCapture;
        companionStatus = this.nativeBridge.getCachedStatus();
      } catch (capErr) {
        const serialized = serializeError(capErr, 'VALIDATION');
        companionStatus = {
          ...companionStatus,
          state: serialized.code === 'SCREEN_CAPTURE_UNAVAILABLE' ? 'screen_unavailable' : 'error',
          screenAvailable: false,
          lastError: serialized.message,
          lastCheckedAt: Date.now(),
        };
      }
    }

    this.state = {
      ...this.state,
      companionStatus,
      visionCapability,
    };

    const visualReady =
      companionStatus.connected &&
      companionStatus.screenAvailable !== false &&
      visionCapability.supportsVision;

    if (visualReady) {
      this.state = {
        ...this.state,
        executionMode: 'visual_computer_use',
        domFallbackUsed: false,
      };
      await this.logActivity({
        phase: 'observing_screen',
        level: 'success',
        title: 'Visual Computer-Use Engine active',
        detail: `Connected to Native Companion v${companionStatus.version ?? '3.0.0'} (${visionCapability.model}).`,
        settings,
      });
      return true;
    }

    // Refuse silent false visual execution when Companion is live but selected AI model is text-only
    if (companionStatus.connected && !visionCapability.supportsVision) {
      const pendingInput: PendingUserInputRequest = {
        id: makeId('input'),
        taskId: 'planning',
        kind: 'verification',
        prompt: visionCapability.reason,
        reason: visionCapability.recommendedModel
          ? `Recommended model: ${visionCapability.recommendedModel} (or Google Gemini API / OpenAI Vision).`
          : 'Enable a vision-capable model or switch Execution Mode to DOM Fallback in Settings.',
        createdAt: Date.now(),
      };
      this.state = {
        ...this.state,
        status: 'waiting_user_input',
        finalStatus: 'NEEDS_USER_INPUT',
        pendingUserInput: pendingInput,
        blockerReason: visionCapability.reason,
      };
      await this.logActivity({
        phase: 'waiting_user_input',
        level: 'warn',
        title: 'Configured AI model does not support Vision',
        detail: visionCapability.reason,
        settings,
      });
      return false;
    }

    if (!settings.agent.allowDomFallback) {
      const setupMsg =
        companionStatus.lastError ??
        'Windows Native Desktop Companion is required for Visual Computer-Use mode.';
      this.state = {
        ...this.state,
        status: 'waiting_user_input',
        finalStatus: 'NEEDS_USER_INPUT',
        pendingUserInput: {
          id: makeId('input'),
          taskId: 'planning',
          kind: 'companion_setup',
          prompt: setupMsg,
          reason: companionStatus.installCommand ?? 'Run native/installer/install-native-host.ps1',
          createdAt: Date.now(),
        },
        blockerReason: setupMsg,
      };
      await this.logActivity({
        phase: 'waiting_user_input',
        level: 'warn',
        title: 'Desktop Companion setup needed for visual mode',
        detail: setupMsg,
        settings,
      });
      return false;
    }

    // Controlled fallback to secondary DOM mode when Native Companion is unavailable and fallback is permitted
    this.state = {
      ...this.state,
      executionMode: 'dom_fallback',
      domFallbackUsed: true,
    };
    await this.logActivity({
      phase: 'understanding',
      level: 'warn',
      title: 'Using secondary DOM fallback mode',
      detail: `Native Companion unavailable (${companionStatus.state}). ${
        !visionCapability.supportsVision ? `${visionCapability.reason} ` : ''
      }Proceeding with controlled DOM execution.`,
      settings,
    });
    return true;
  }

  private async planAndRun(settings: ExtensionSettings): Promise<void> {
    if (!this.state) return;
    this.loopRunning = true;
    this.scheduleKeepalive(true);

    try {
      // Check Gemini readiness before planning (offering configured fallback if unavailable)
      const activeMode = this.state.activeReasoningMode ?? settings.ai.mode;
      if (activeMode === 'gemini_web') {
        await this.logActivity({
          phase: 'connecting_gemini',
          level: 'info',
          title: 'Connecting to Gemini browser session',
          settings,
        });
        const gStatus = await this.deps.geminiBridge.checkStatus(this.state.geminiTabId);
        if (!gStatus.authenticated || !gStatus.interfaceReady) {
          const gErr = new CodePilotError(
            'GEMINI',
            gStatus.errorCode ?? 'GEMINI_AUTH_REQUIRED',
            gStatus.errorMessage ?? 'Gemini browser session is not ready.'
          );
          const approvedFallback = await this.offerProviderFallback(settings, gErr);
          if (!approvedFallback) {
            throw gErr;
          }
        } else {
          this.state = { ...this.state, geminiTabId: gStatus.tabId };
        }
      }

      const modeReady = await this.prepareExecutionMode(settings);
      if (!modeReady || !this.state || this.runAbortController?.signal.aborted) {
        return;
      }

      // Ensure target browser window and side panel remain visible side-by-side before inspecting
      const winInfo = await this.deps.tabController
        .activateBrowserWindowForExecution(this.state.targetTabId)
        .catch(() => ({}));
      if (winInfo && typeof (winInfo as { tabId?: number }).tabId === 'number' && this.state.targetTabId == null) {
        this.state = { ...this.state, targetTabId: (winInfo as { tabId?: number }).tabId ?? null };
      }
      await this.emitExecutionEvent({
        type: 'browser_window_activated',
        text: 'Keeping browser visible beside agent panel...',
        taskId: 'planning',
      });

      // Inspect initial target page observation (plus visual screen if in visual mode)
      let initialObservation: PageObservation | null = null;
      if (typeof this.state.targetTabId === 'number') {
        await this.emitExecutionEvent({
          type: 'page_observed',
          text:
            this.state.executionMode === 'visual_computer_use'
              ? 'Observing browser viewport...'
              : 'Inspecting active browser tab...',
          taskId: 'planning',
        });
        await this.logActivity({
          phase:
            this.state.executionMode === 'visual_computer_use'
              ? 'observing_screen'
              : 'inspecting_page',
          level: 'info',
          title:
            this.state.executionMode === 'visual_computer_use'
              ? 'Observing browser screen & window layout'
              : 'Inspecting active browser tab',
          settings,
        });
        try {
          initialObservation = await this.deps.tabController.observePage(
            this.state.targetTabId,
            this.state.parsedInstructions.aiCommunicationRules.maxContextChars
          );
          this.state = {
            ...this.state,
            lastObservation: initialObservation,
            tabObservations: this.recordTabObservation(initialObservation),
          };
          await this.persistState();
        } catch {
          // If target tab is currently restricted or blank, planning can still propose navigation
        }
      }

      // Phase A-C: Ask Gemini to understand & decompose into atomic dependency-ordered plan
      await this.logActivity({
        phase: 'planning',
        level: 'info',
        title: 'Creating structured execution plan',
        settings,
      });

      const planPrompt = buildPlanningPrompt({
        objective: this.state.objective,
        instructions: this.state.parsedInstructions,
        observation: initialObservation,
      });

      const rawPlanText = await this.requestReasoning({
        prompt: planPrompt,
        imageDataUrl:
          this.state.executionMode === 'visual_computer_use'
            ? this.lastVisualCapture?.dataUrl
            : undefined,
        settings,
        instructions: this.state.parsedInstructions,
        originForPreview: initialObservation?.origin || 'about:blank',
        dataSummary: [
          `Objective: ${this.state.objective}`,
          initialObservation ? `Page URL: ${initialObservation.url}` : 'No initial page observation',
        ],
        startNewChat: settings.ai.geminiWeb.startFreshChatPerTask,
      });

      if (this.runAbortController?.signal.aborted || !this.state) return;

      const parsedPlan = validatePlanDependencies(
        parsePlanFromGeminiResponse(rawPlanText, this.state.objective)
      );
      const readyPlan: ExecutionPlan = {
        ...parsedPlan,
        status: 'executing',
      };

      this.state = {
        ...this.state,
        status: 'running',
        plan: readyPlan,
      };
      await this.emitExecutionEvent({
        type: 'plan_created',
        text: `Planned ${readyPlan.tasks.length} step${readyPlan.tasks.length === 1 ? '' : 's'} for your request...`,
        taskId: 'planning',
      });
      await this.logActivity({
        phase: 'planning',
        level: 'success',
        title: `Plan ready (${readyPlan.tasks.length} tasks)`,
        detail: readyPlan.tasks.map((t) => `${t.id}: ${t.description}`).join(' | '),
        settings,
      });

      if (this.state.executionMode === 'visual_computer_use') {
        await this.runVisualLoop();
      } else {
        await this.runLoop();
      }
    } catch (err) {
      await this.handleEngineError(err, settings);
    } finally {
      this.loopRunning = false;
      this.scheduleKeepalive(false);
    }
  }

  private async runLoop(): Promise<void> {
    while (this.state && this.state.status === 'running') {
      if (this.runAbortController?.signal.aborted) break;

      const settings = await loadSettings();
      const limitsCheck = checkExecutionLimits(this.state, settings.agent);
      if (limitsCheck.exceeded) {
        await this.emitViewportActivity({ status: 'idle', phase: 'idle', label: '' });
        this.state = {
          ...this.state,
          status: 'paused',
          blockerReason: limitsCheck.reason,
        };
        await this.logActivity({
          phase: 'stopped',
          level: 'warn',
          title: 'Execution limit reached',
          detail: limitsCheck.reason,
          settings,
        });
        break;
      }

      if (!this.state.plan) {
        throw new CodePilotError('AGENT', 'INVALID_PLAN', 'No execution plan available.');
      }

      const nextTask = getNextRunnableTask(this.state.plan);
      if (!nextTask) {
        await this.verifyFinalObjective(settings);
        break;
      }

      // Mark task in_progress
      if (nextTask.status !== 'in_progress') {
        this.state = {
          ...this.state,
          currentTaskId: nextTask.id,
          plan: updateTaskInPlan(this.state.plan, nextTask.id, {
            status: 'in_progress',
            startedAt: nextTask.startedAt ?? Date.now(),
          }),
        };
        await this.persistState();
      } else {
        this.state = { ...this.state, currentTaskId: nextTask.id };
      }

      // 1. OBSERVE
      if (typeof this.state.targetTabId !== 'number') {
        try {
          const fallbackTab = await this.deps.tabController.resolveTargetTab(null);
          if (
            typeof fallbackTab.id === 'number' &&
            !isGeminiUrl(fallbackTab.url) &&
            !isRestrictedBrowserUrl(fallbackTab.url)
          ) {
            this.state = { ...this.state, targetTabId: fallbackTab.id };
          }
        } catch {
          // No controllable non-Gemini tab open yet; allow planner/open_tab to open target page
        }
      }

      await this.emitExecutionEvent({
        type: 'page_observed',
        text:
          typeof this.state.targetTabId === 'number'
            ? `Observing ${formatFriendlyHost(this.state.lastObservation?.url)}...`
            : 'Checking browser tabs...',
        taskId: nextTask.id,
      });
      await this.logActivity({
        phase: 'inspecting_page',
        level: 'info',
        title: `Inspecting webpage for ${nextTask.id}`,
        detail: nextTask.description,
        taskId: nextTask.id,
        settings,
      });

      let observation: PageObservation;
      if (typeof this.state.targetTabId === 'number') {
        const currentTabId = this.state.targetTabId;
        try {
          observation = await this.deps.tabController.observePage(
            currentTabId,
            this.state.parsedInstructions.aiCommunicationRules.maxContextChars
          );
          this.state = {
            ...this.state,
            permissionRequiredUrl: undefined,
            lastObservation: observation,
            tabObservations: this.recordTabObservation(observation),
          };
          await this.persistState();
        } catch (err) {
          const serialized = serializeError(err, 'BROWSER');
          if (serialized.code === 'PERMISSION_DENIED') {
            const tabInfo = await chrome.tabs?.get?.(currentTabId).catch(() => null);
            this.state = {
              ...this.state,
              permissionRequiredUrl: tabInfo?.url ?? this.state.lastObservation?.url,
            };
            await this.persistState();
            throw err;
          }
          if (serialized.code === 'TAB_UNAVAILABLE' || serialized.code === 'UNSUPPORTED_WEBSITE') {
            this.state = { ...this.state, targetTabId: null };
            observation = {
              tabId: 0,
              url: 'about:blank',
              title: 'No Controllable Webpage Tab Open',
              origin: 'about:blank',
              timestamp: Date.now(),
              visibleTextSummary:
                'Current tab is unavailable, closed, or a restricted browser internal page. Use open_tab with a valid http(s) URL to open the target website.',
              headings: [],
              interactiveElements: [],
              alertsOrErrors: [serialized.message],
              platform: 'unsupported',
              isAssessmentRestricted: false,
              assessmentIndicators: [],
              domSignature: 'empty-no-tab',
            };
          } else {
            throw err;
          }
        }
      } else {
        observation = {
          tabId: 0,
          url: 'about:blank',
          title: 'No Controllable Webpage Tab Open',
          origin: 'about:blank',
          timestamp: Date.now(),
          visibleTextSummary:
            'No controllable non-Gemini webpage tab is currently selected. Use open_tab with a valid http(s) URL to open the target website.',
          headings: [],
          interactiveElements: [],
          alertsOrErrors: [],
          platform: 'unsupported',
          isAssessmentRestricted: false,
          assessmentIndicators: [],
          domSignature: 'empty-no-tab',
        };
      }

      if (this.state.status !== 'running' || this.runAbortController?.signal.aborted) break;

      // 2. THINK (consult Gemini / AI provider for next single validated action)
      await this.emitExecutionEvent({
        type: 'analysis_started',
        text: `Analyzing next step (${nextTask.description.slice(0, 44)})...`,
        taskId: nextTask.id,
      });
      await this.logActivity({
        phase: 'connecting_gemini',
        level: 'info',
        title: `Requesting next step for ${nextTask.id}`,
        taskId: nextTask.id,
        settings,
      });

      if (!this.state.plan) break;
      const openTabs: BrowserTabInfo[] = await this.deps.tabController.listTabs().catch(() => []);
      const stepPrompt = buildNextActionPrompt({
        objective: this.state.objective,
        instructions: this.state.parsedInstructions,
        plan: this.state.plan,
        currentTask: nextTask,
        observation,
        recentHistory: this.state.actionHistory,
        lastResult: this.state.lastSuccessfulAction,
        recoveryFeedback: this.lastRecoveryFeedback,
        openTabs,
        tabObservations: this.state.tabObservations,
      });
      this.lastRecoveryFeedback = undefined;

      const rawActionText = await this.requestReasoning({
        prompt: stepPrompt,
        settings,
        instructions: this.state.parsedInstructions,
        originForPreview: observation.origin,
        dataSummary: [
          `Task ${nextTask.id}: ${nextTask.description}`,
          `URL: ${observation.url}`,
          `Interactive elements: ${observation.interactiveElements.length}`,
        ],
      });

      if (!this.state || !this.state.plan || this.state.status !== 'running' || this.runAbortController?.signal.aborted) break;
      const currentPlan = this.state.plan;

      const parsedAction = parseActionFromGeminiResponse(rawActionText, nextTask.id);
      const decision = validateActionPolicy({
        rawAction: parsedAction,
        fallbackTaskId: nextTask.id,
        currentObservation: observation,
        instructions: this.state.parsedInstructions,
        settings,
        objective: this.state.objective,
      });
      const action = decision.action;
      this.state = { ...this.state, currentAction: action };

      // Handle meta-control actions proposed by Gemini
      if (action.type === 'complete_task') {
        const evidenceList = [...(nextTask.evidence ?? [])];
        if (observation.url && observation.url !== 'about:blank') {
          evidenceList.push(`Observed URL: ${observation.url}`);
        }
        if (action.resultNote ?? action.rationale) {
          evidenceList.push(action.resultNote ?? action.rationale);
        }
        this.state = {
          ...this.state,
          plan: updateTaskInPlan(currentPlan, nextTask.id, {
            status: 'completed',
            actualResult: action.resultNote ?? action.rationale,
            evidence: [...new Set(evidenceList)].slice(-6),
            missingRequirements: [],
            verificationStatus: 'verified',
            resultSummary: action.resultNote ?? action.rationale,
            completedAt: Date.now(),
          }),
          currentAction: null,
        };
        await this.logActivity({
          phase: 'verifying_result',
          level: 'success',
          title: `Completed ${nextTask.id}`,
          detail: action.resultNote ?? action.rationale,
          taskId: nextTask.id,
          actionType: 'complete_task',
          settings,
        });
        continue;
      }

      if (action.type === 'ask_user') {
        this.state = {
          ...this.state,
          status: 'paused',
          blockerReason: action.resultNote ?? action.rationale,
          currentAction: null,
        };
        await this.emitViewportActivity({
          status: 'waiting',
          phase: 'waiting',
          label: 'Waiting for user input',
        });
        await this.logActivity({
          phase: 'waiting_approval',
          level: 'warn',
          title: `Agent paused for user input on ${nextTask.id}`,
          detail: action.resultNote ?? action.rationale,
          taskId: nextTask.id,
          actionType: 'ask_user',
          settings,
        });
        break;
      }

      if (action.type === 'replan') {
        const nextTasks = action.replanTasks ?? [];
        const updatedPlan = replaceRemainingTasks(currentPlan, nextTasks);
        this.state = {
          ...this.state,
          plan: updatedPlan,
          currentAction: null,
        };
        await this.logActivity({
          phase: 'planning',
          level: 'info',
          title: 'Replanned remaining workflow tasks',
          detail: action.rationale,
          taskId: nextTask.id,
          actionType: 'replan',
          settings,
        });
        continue;
      }

      if (action.type === 'fail_task') {
        await this.emitViewportActivity({
          status: 'error',
          phase: 'error',
          label: `Task failed: ${(action.resultNote ?? action.rationale).slice(0, 48)}`,
          autoHideMs: 3200,
        });
        this.state = {
          ...this.state,
          status: 'failed',
          blockerReason: action.resultNote ?? action.rationale,
          plan: updateTaskInPlan(currentPlan, nextTask.id, {
            status: 'failed',
            verificationStatus: 'failed',
            missingRequirements: [action.resultNote ?? action.rationale],
            lastError: action.resultNote ?? action.rationale,
          }),
          currentAction: null,
        };
        await this.logActivity({
          phase: 'error',
          level: 'error',
          title: `Task ${nextTask.id} could not be completed`,
          detail: action.resultNote ?? action.rationale,
          taskId: nextTask.id,
          actionType: 'fail_task',
          settings,
        });
        if (this.state) {
          await archiveAutonomousSession(this.state);
        }
        break;
      }

      // Check loop detection before executing action
      const fingerprint = computeActionFingerprint(action, observation.url);
      const projectedHistory = [
        ...this.state.actionHistory,
        {
          taskId: nextTask.id,
          actionType: action.type,
          fingerprint,
          url: observation.url,
          ok: true,
          timestamp: Date.now(),
        },
      ];
      const loopCheck = detectActionLoop(
        projectedHistory,
        settings.agent.loopDetectionWindow,
        settings.agent.loopRepeatThreshold
      );
      if (loopCheck.detected) {
        await this.emitViewportActivity({ status: 'idle', phase: 'idle', label: '' });
        this.state = {
          ...this.state,
          status: 'paused',
          blockerReason: loopCheck.reason,
          currentAction: null,
        };
        await this.logActivity({
          phase: 'recovering',
          level: 'warn',
          title: 'Loop detected — execution paused',
          detail: loopCheck.reason,
          taskId: nextTask.id,
          actionType: action.type,
          settings,
        });
        break;
      }

      // 3. USER APPROVAL GATE IF REQUIRED
      if (decision.requiresApproval) {
        const approvalId = makeId('appr');
        await this.emitViewportActivity({
          status: 'waiting',
          phase: 'waiting',
          label: `Waiting for approval: ${action.type}`,
        });
        this.state = {
          ...this.state,
          status: 'waiting_approval',
          pendingApproval: {
            id: approvalId,
            taskId: nextTask.id,
            action,
            actionCategory: classifyActionCategory(action, observation),
            reason: decision.approvalReason ?? 'Action requires explicit user approval.',
            targetUrl: action.url ?? observation.url,
            createdAt: Date.now(),
          },
        };
        await this.logActivity({
          phase: 'waiting_approval',
          level: 'info',
          title: `Approval requested: ${action.type}`,
          detail: decision.approvalReason ?? action.rationale,
          taskId: nextTask.id,
          actionType: action.type,
          settings,
        });

        const approved = await this.waitForApprovalResolution(approvalId);
        if (!approved) {
          await this.emitViewportActivity({ status: 'idle', phase: 'idle', label: '' });
          if (this.state) {
            this.state = {
              ...this.state,
              pendingApproval: null,
              status: this.state.status === 'stopped' ? 'stopped' : 'paused',
              blockerReason:
                this.state.status === 'stopped'
                  ? this.state.blockerReason
                  : 'Action approval declined by user.',
              currentAction: null,
            };
            await this.persistState();
          }
          break;
        }
        if (this.state) {
          this.state = {
            ...this.state,
            status: 'running',
            pendingApproval: null,
          };
          await this.persistState();
        }
      }

      if (this.state.status !== 'running' || this.runAbortController?.signal.aborted) break;

      // 4. ACT (persist durable pre-action checkpoint first to avoid duplicate consequential retries)
      const checkpoint: ExecutionCheckpoint = {
        checkpointId: makeId('cp'),
        timestamp: Date.now(),
        taskId: nextTask.id,
        phase: 'executing_action',
        actionType: action.type,
        consequential: ['click', 'type', 'press_key', 'navigate', 'open_tab', 'close_tab', 'insert_code', 'select_option'].includes(
          action.type
        ),
        urlBefore: observation.url,
        domSignatureBefore: observation.domSignature,
        outcome: 'pending',
      };
      this.state = {
        ...this.state,
        checkpoints: [...(this.state.checkpoints ?? []), checkpoint].slice(-50),
      };
      await this.persistState();

      const targetHint =
        action.target?.accessibleName ??
        action.target?.label ??
        action.target?.text ??
        action.url ??
        action.type;
      const actionEvt = describeActionEventText({
        actionType: action.type,
        targetLabel: String(targetHint),
        url: action.url,
        text: action.text,
        key: action.key,
        objective: this.state.objective,
      });
      await this.emitExecutionEvent({
        type: actionEvt.type,
        text: actionEvt.text,
        taskId: nextTask.id,
      });

      await this.logActivity({
        phase: 'executing_action',
        level: 'info',
        title: `Executing ${action.type} (${nextTask.id})`,
        detail: action.rationale,
        taskId: nextTask.id,
        actionType: action.type,
        settings,
      });

      const execResult = await this.deps.tabController.executeAction({
        tabId: this.state.targetTabId ?? 0,
        action,
        insertCodeViaMainWorld: this.deps.insertCodeViaMainWorld,
        enableScreenshots: settings.agent.enableScreenshots,
      });

      // 5. VERIFY & RECORD
      await this.emitExecutionEvent({
        type:
          action.type === 'type' || action.type === 'press_key'
            ? 'keyboard_action_completed'
            : 'mouse_action_completed',
        text: execResult.summary,
        taskId: nextTask.id,
        status: execResult.ok ? 'done' : 'warn',
      });
      await this.recordActionOutcome(action, execResult, settings, checkpoint.checkpointId);
    }
  }

  private async recordActionOutcome(
    action: ProposedAction,
    result: ActionExecutionResult,
    settings: ExtensionSettings,
    checkpointId?: string
  ): Promise<void> {
    if (!this.state) return;

    const fingerprint = computeActionFingerprint(action, result.beforeUrl);
    const historyEntry = {
      taskId: action.taskId,
      actionType: action.type,
      fingerprint,
      url: result.afterUrl || result.beforeUrl,
      ok: result.ok,
      timestamp: Date.now(),
    };

    const nextRetries = { ...this.state.retryCounters };
    if (result.ok && result.verifiedOutcome) {
      delete nextRetries[action.taskId];
    }

    const updatedCheckpoints = (this.state.checkpoints ?? []).map((cp) =>
      checkpointId && cp.checkpointId === checkpointId
        ? { ...cp, outcome: (result.ok ? 'succeeded' : 'failed') as 'succeeded' | 'failed' }
        : cp
    );

    const previousTargetTabId = this.state.targetTabId;
    const resData =
      result.data && typeof result.data === 'object'
        ? (result.data as { newTargetTabId?: number | null })
        : null;
    const nextTargetTabId =
      resData && ('newTargetTabId' in resData)
        ? resData.newTargetTabId ?? null
        : this.state.targetTabId;

    if (
      typeof previousTargetTabId === 'number' &&
      previousTargetTabId !== nextTargetTabId
    ) {
      await this.deps.tabController
        .setViewportActivity(previousTargetTabId, { status: 'idle', phase: 'idle', label: '' })
        .catch(() => undefined);
    }

    const updatedPlan = this.state.plan
      ? (() => {
          const existingTask = this.state.plan.tasks.find((t) => t.id === action.taskId);
          if (!existingTask) return this.state.plan;
          const nextEvidence = [
            ...(existingTask.evidence ?? []),
            ...(result.evidence ?? []),
            `${action.type}: ${result.summary}`,
          ];
          return updateTaskInPlan(this.state.plan, action.taskId, {
            expectedResult: existingTask.expectedResult ?? action.expectedOutcome,
            actualResult: result.summary,
            evidence: [...new Set(nextEvidence)].slice(-8),
            verificationStatus: result.verifiedOutcome ? 'verified' : existingTask.verificationStatus ?? 'unverified',
          });
        })()
      : null;

    if (
      ['click', 'type', 'select_option'].includes(action.type) &&
      result.ok &&
      !result.stateChanged &&
      !result.verifiedOutcome
    ) {
      this.lastRecoveryFeedback =
        `POST-ACTION VERIFICATION NOTE: "${action.type}" ran (${result.summary}) without an immediate observable DOM/URL change. ` +
        'Inspect the updated page carefully or try scrolling/waiting/an alternative control before calling complete_task.';
    }

    this.state = {
      ...this.state,
      targetTabId: nextTargetTabId,
      plan: updatedPlan,
      actionHistory: [...this.state.actionHistory, historyEntry].slice(-100),
      checkpoints: updatedCheckpoints,
      totalActionsExecuted: this.state.totalActionsExecuted + 1,
      retryCounters: nextRetries,
      lastSuccessfulAction: result.ok ? result : this.state.lastSuccessfulAction,
      lastScreenshotDataUrl: result.screenshotDataUrl ?? this.state.lastScreenshotDataUrl,
      currentAction: null,
      updatedAt: Date.now(),
    };

    await this.logActivity({
      phase: 'verifying_result',
      level: result.ok ? 'success' : 'warn',
      title: result.ok
        ? `Verified ${action.type}: ${result.summary}`
        : `Action ${action.type} incomplete`,
      detail: result.summary,
      taskId: action.taskId,
      actionType: action.type,
      settings,
    });
  }

  private async verifyFinalObjective(settings: ExtensionSettings): Promise<void> {
    if (!this.state || !this.state.plan) return;

    let finalObservation = this.state.lastObservation;
    if (typeof this.state.targetTabId === 'number') {
      try {
        finalObservation = await this.deps.tabController.observePage(
          this.state.targetTabId,
          this.state.parsedInstructions.aiCommunicationRules.maxContextChars
        );
        this.state = { ...this.state, lastObservation: finalObservation };
      } catch {
        // Use last known observation if tab became unavailable
      }
    }

    await this.emitExecutionEvent({
      type: 'verification_started',
      text: /\b(play|playback|video|youtube)\b/i.test(this.state.objective)
        ? 'Verifying playback...'
        : 'Verifying outcome...',
      taskId: 'verification',
    });

    const playbackCheck = await this.verifyMediaPlaybackIfRequired(
      this.state.objective,
      finalObservation
    );
    finalObservation = playbackCheck.observation;

    if (!this.state?.plan) return;
    const activePlan = this.state.plan;

    const verifyPrompt = buildFinalVerificationPrompt({
      objective: this.state.objective,
      plan: activePlan,
      observation: finalObservation,
      instructions: this.state.parsedInstructions,
      recoveryHistory: this.state.recoveryNotes,
    });

    let completed: boolean;
    let summary: string;
    let remainingGaps: string[];
    let expectedResults: string[] = [];
    let actualResults: string[] = [];
    let evidence: string[] = [];

    try {
      const verifyRaw = await this.requestReasoning({
        prompt: verifyPrompt,
        settings,
        instructions: this.state.parsedInstructions,
        originForPreview: finalObservation?.origin || 'about:blank',
        dataSummary: ['Final completion verification check'],
      });
      const parsed = parseVerificationFromGeminiResponse(verifyRaw);
      const latestPlan = this.state?.plan ?? activePlan;
      remainingGaps = playbackCheck.playbackGap
        ? [playbackCheck.playbackGap, ...parsed.remainingGaps]
        : parsed.remainingGaps;
      completed =
        parsed.objectiveCompleted &&
        isPlanComplete(latestPlan) &&
        !playbackCheck.playbackGap;
      summary = parsed.summary;
      expectedResults =
        parsed.expectedResults.length > 0
          ? parsed.expectedResults
          : latestPlan.completionConditions.length > 0
            ? latestPlan.completionConditions
            : latestPlan.tasks.map((t) => t.expectedResult ?? t.completionCriteria);
      actualResults =
        parsed.actualResults.length > 0
          ? parsed.actualResults
          : latestPlan.tasks.map((t) => t.actualResult ?? t.resultSummary ?? t.status);
      evidence =
        parsed.evidence.length > 0
          ? parsed.evidence
          : latestPlan.tasks.flatMap((t) => t.evidence ?? []).slice(-8);

      // Autonomous verification-failure recovery & replanning cycle when genuine gaps remain
      const gapSig = remainingGaps.join('||').toLowerCase();
      const verificationAttempts = this.state?.verificationAttempts ?? 0;
      const limitsCheck = this.state ? checkExecutionLimits(this.state, settings.agent) : { exceeded: true };

      if (
        !completed &&
        remainingGaps.length > 0 &&
        verificationAttempts < 2 &&
        gapSig !== this.lastVerificationGapSignature &&
        !limitsCheck.exceeded &&
        !this.runAbortController?.signal.aborted &&
        this.state
      ) {
        this.lastVerificationGapSignature = gapSig;
        await this.emitViewportActivity({
          status: 'error',
          phase: 'error',
          label: 'Verification incomplete — replanning...',
        });
        this.state = {
          ...this.state,
          status: 'recovering',
          verificationAttempts: verificationAttempts + 1,
          recoveryNotes: [
            ...this.state.recoveryNotes,
            `Verification cycle ${verificationAttempts + 1} detected missing criteria: ${remainingGaps.join('; ')}`,
          ].slice(-20),
        };
        await this.logActivity({
          phase: 'recovering',
          level: 'warn',
          title: 'Verification failed — determining alternative approach',
          detail: remainingGaps.join('; '),
          settings,
        });

        const replanPrompt = buildVerificationReplanPrompt({
          objective: this.state.objective,
          plan: latestPlan,
          remainingGaps,
          failureSummary: summary,
          observation: finalObservation,
          instructions: this.state.parsedInstructions,
        });

        try {
          const replanRaw = await this.requestReasoning({
            prompt: replanPrompt,
            settings,
            instructions: this.state.parsedInstructions,
            originForPreview: finalObservation?.origin || 'about:blank',
            dataSummary: ['Verification recovery replan check'],
          });
          const replanObj = extractJsonFromText(replanRaw) as
            | { blocked?: boolean; reason?: string; tasks?: Array<Record<string, unknown>> }
            | null;

          if (replanObj && !replanObj.blocked && Array.isArray(replanObj.tasks) && replanObj.tasks.length > 0 && this.state) {
            const recoveredPlan = replaceRemainingTasks(latestPlan, replanObj.tasks as Array<{
              id?: string;
              description: string;
              priority?: 'high' | 'medium' | 'low';
              dependencies?: string[];
              completionCriteria?: string;
            }>);
            this.lastRecoveryFeedback =
              `VERIFICATION RECOVERY: Previous verification reported gaps: ${remainingGaps.join('; ')}. Execute the corrective tasks using an alternative strategy and verify again.`;
            this.state = {
              ...this.state,
              status: 'running',
              plan: recoveredPlan,
            };
            await this.logActivity({
              phase: 'planning',
              level: 'info',
              title: `Replanned ${replanObj.tasks.length} corrective task(s) after verification`,
              detail: remainingGaps.join('; '),
              settings,
            });
            await this.runLoop();
            return;
          }
          if (replanObj?.blocked && replanObj.reason) {
            remainingGaps = [replanObj.reason, ...remainingGaps];
          }
        } catch {
          // Fall through cleanly to honest paused verification state if replan itself errors
        }
      }
    } catch (err) {
      const serialized = serializeError(err, 'AI');
      completed = false;
      summary = `All planned tasks executed, but final verification failed (${serialized.message}). Inspect the page and click Resume or Retry to verify completion.`;
      remainingGaps = [serialized.message];
    }

    if (!this.state) return;
    const planForUpdate = this.state.plan ?? activePlan;
    const verdict = buildTaskSpecificVerdict({
      objective: this.state.objective,
      completed,
      partial:
        !completed &&
        planForUpdate.tasks.some((t) => t.status === 'completed') &&
        remainingGaps.length > 0 &&
        Boolean(finalObservation?.media?.playing || (this.state.totalActionsExecuted ?? 0) > 0),
      aiSummary: summary,
      plan: planForUpdate,
      observation: finalObservation,
      actionHistory: this.state.actionHistory,
      remainingGaps,
      blockerReason: completed ? undefined : remainingGaps[0] ?? summary,
      tabObservations: this.state.tabObservations,
    });

    this.state = {
      ...this.state,
      status: completed ? 'completed' : 'paused',
      finalStatus: completed
        ? this.state.domFallbackUsed
          ? 'COMPLETED_WITH_LIMITATIONS'
          : 'COMPLETED'
        : 'FAILED',
      completedAt: completed ? Date.now() : undefined,
      finalSummary: verdict.summary,
      finalVerification: {
        objectiveCompleted: completed,
        summary: verdict.summary,
        verdictStyle: verdict.verdictStyle,
        mediaVerified: Boolean(finalObservation?.media?.playing),
        expectedResults,
        actualResults,
        evidence,
        remainingGaps,
        recoveryHistory: this.state.recoveryNotes,
        verifiedAt: Date.now(),
      },
      blockerReason: completed ? undefined : verdict.summary,
      plan: {
        ...planForUpdate,
        status: completed ? 'completed' : planForUpdate.status,
      },
      currentTaskId: null,
      currentAction: null,
    };

    await this.emitExecutionEvent({
      type: completed ? 'task_completed' : 'task_failed',
      text: verdict.summary,
      taskId: 'verification',
      status: completed ? 'done' : 'error',
    });

    await this.logActivity({
      phase: completed ? 'completed' : 'recovering',
      level: completed ? 'success' : 'warn',
      title: completed ? 'Objective completed & verified' : 'Verification flagged incomplete items',
      detail: summary,
      settings,
    });

    if (completed && this.state) {
      await archiveAutonomousSession(this.state);
    }
  }

  private async pauseForCompanionReconnect(
    taskId: string,
    err: unknown,
    settings: ExtensionSettings
  ): Promise<void> {
    if (!this.state) return;
    await this.nativeBridge.releaseAll();
    const serialized = serializeError(err, 'VALIDATION');
    this.state = {
      ...this.state,
      status: 'waiting_user_input',
      finalStatus: 'NEEDS_USER_INPUT',
      companionStatus: this.nativeBridge.getCachedStatus(),
      pendingUserInput: {
        id: makeId('input'),
        taskId,
        kind: 'companion_setup',
        prompt: 'Desktop Companion disconnected or screen unavailable mid-task.',
        reason: serialized.message,
        createdAt: Date.now(),
      },
      blockerReason: serialized.message,
      currentAction: null,
    };
    await this.emitViewportActivity({
      status: 'waiting',
      phase: 'waiting',
      label: 'Companion reconnect needed',
    });
    await this.logActivity({
      phase: 'waiting_user_input',
      level: 'error',
      title: 'Desktop Companion disconnected mid-task',
      detail: serialized.message,
      taskId,
      settings,
    });
  }

  private async runVisualLoop(): Promise<void> {
    let stepIndex = 0;
    while (this.state && this.state.status === 'running') {
      if (this.runAbortController?.signal.aborted) break;

      const settings = await loadSettings();
      const limitsCheck = checkExecutionLimits(this.state, settings.agent);
      if (limitsCheck.exceeded) {
        await this.emitViewportActivity({ status: 'idle', phase: 'idle', label: '' });
        this.state = {
          ...this.state,
          status: 'paused',
          finalStatus: 'FAILED',
          blockerReason: limitsCheck.reason,
        };
        await this.logActivity({
          phase: 'stopped',
          level: 'warn',
          title: 'Execution limit reached',
          detail: limitsCheck.reason,
          settings,
        });
        break;
      }

      if (!this.state.plan) {
        throw new CodePilotError('AGENT', 'INVALID_PLAN', 'No execution plan available.');
      }

      const nextTask = getNextRunnableTask(this.state.plan);
      if (!nextTask) {
        await this.verifyFinalVisualObjective(settings);
        break;
      }

      if (nextTask.status !== 'in_progress') {
        this.state = {
          ...this.state,
          currentTaskId: nextTask.id,
          plan: updateTaskInPlan(this.state.plan, nextTask.id, {
            status: 'in_progress',
            startedAt: nextTask.startedAt ?? Date.now(),
          }),
        };
        await this.persistState();
      } else {
        this.state = { ...this.state, currentTaskId: nextTask.id };
      }

      if (!this.state?.plan) {
        throw new CodePilotError('AGENT', 'INVALID_PLAN', 'Execution plan cleared mid-run.');
      }
      const activeVisualPlan = this.state.plan;

      const useFastMode = settings.agent.visualFastMode && this.visualNoChangeStreak === 0;
      const tabInfo =
        typeof this.state.targetTabId === 'number'
          ? await chrome.tabs?.get?.(this.state.targetTabId).catch(() => null)
          : null;

      await this.emitExecutionEvent({
        type: 'page_observed',
        text: `Observing ${formatFriendlyHost(tabInfo?.url ?? this.state.lastObservation?.url)}...`,
        taskId: nextTask.id,
      });

      const panelInsetPx = await this.deps.tabController
        .measureSidePanelInsetPx(this.state.targetTabId)
        .catch(() => 0);

      let capture: ScreenCaptureResult;
      try {
        capture = await this.computerUse.captureObservation({
          titleHint: tabInfo?.title ?? this.state.lastObservation?.title,
          fastMode: useFastMode,
          focusFirst: stepIndex === 0,
          sidePanelWidthPx: panelInsetPx,
        });
        this.lastVisualCapture = capture;
        stepIndex += 1;
      } catch (capErr) {
        await this.pauseForCompanionReconnect(nextTask.id, capErr, settings);
        break;
      }

      await this.emitExecutionEvent({
        type: 'analysis_started',
        text: `Analyzing screen (${nextTask.description.slice(0, 42)})...`,
        taskId: nextTask.id,
      });
      await this.logActivity({
        phase: 'analyzing_screen',
        level: 'info',
        title: `Analyzing visual screen for ${nextTask.id}`,
        detail: `Captured ${capture.imageWidth}x${capture.imageHeight} browser frame`,
        taskId: nextTask.id,
        settings,
      });

      const promptText = buildVisualStepPromptText({
        objective: this.state.objective,
        instructionsSummary:
          this.state.parsedInstructions.rawMarkdown.slice(0, 1200) || this.state.objective,
        plan: activeVisualPlan,
        currentTask: nextTask,
        capture,
        activeTabUrl: tabInfo?.url ?? this.state.lastObservation?.url,
        activeTabTitle: capture.window?.title ?? tabInfo?.title ?? this.state.lastObservation?.title,
        recentSteps: this.visualStepHistory,
        recoveryNotes: [
          ...this.state.recoveryNotes,
          ...(this.lastRecoveryFeedback ? [this.lastRecoveryFeedback] : []),
        ],
      });

      const rawResponse = await this.requestReasoning({
        prompt: promptText,
        imageDataUrl: capture.dataUrl,
        settings,
        instructions: this.state.parsedInstructions,
        originForPreview: tabInfo?.url || 'browser-window',
        dataSummary: [
          `Task ${nextTask.id}: ${nextTask.description}`,
          `Screen frame: ${capture.imageWidth}x${capture.imageHeight}`,
        ],
      });

      if (this.runAbortController?.signal.aborted || !this.state) break;

      const vAction = parseVisualActionResponse(rawResponse, nextTask.id);
      const maskedVisual = maskVisualActionForDisplay(vAction);
      const mappedAction = mapVisualToProposedAction(maskedVisual);

      this.state = {
        ...this.state,
        currentAction: mappedAction,
        ...(settings.agent.enableScreenshots && !vAction.isCredentialField
          ? { lastScreenshotDataUrl: capture.dataUrl }
          : {}),
      };

      if (vAction.action === 'ask_user' || vAction.isCredentialField) {
        const isSecret = Boolean(vAction.isCredentialField);
        await this.emitViewportActivity({
          status: 'waiting',
          phase: 'waiting',
          label: isSecret ? 'Waiting for secure credential entry' : 'Waiting for user input',
        });
        this.state = {
          ...this.state,
          status: 'waiting_user_input',
          finalStatus: 'NEEDS_USER_INPUT',
          pendingUserInput: {
            id: makeId('input'),
            taskId: nextTask.id,
            kind: isSecret
              ? 'credential'
              : /captcha|2fa|otp/i.test(`${vAction.observation} ${vAction.reason}`)
                ? 'captcha'
                : 'clarification',
            prompt: vAction.credentialPromptLabel ?? vAction.reason,
            reason: vAction.observation,
            secret: isSecret,
            targetLocation: vAction.location,
            targetLabel: vAction.target,
            createdAt: Date.now(),
          },
          blockerReason: vAction.reason,
          currentAction: null,
        };
        await this.logActivity({
          phase: 'waiting_user_input',
          level: 'warn',
          title: isSecret ? 'Waiting for masked password input' : 'Waiting for user input',
          detail: vAction.reason,
          taskId: nextTask.id,
          settings,
        });
        break;
      }

      if (vAction.action === 'fail') {
        await this.emitViewportActivity({
          status: 'failed',
          phase: 'failed',
          label: `Blocked: ${vAction.reason.slice(0, 42)}`,
          autoHideMs: 3200,
        });
        this.state = {
          ...this.state,
          status: 'failed',
          finalStatus: 'FAILED',
          blockerReason: vAction.reason,
          plan: updateTaskInPlan(this.state.plan ?? activeVisualPlan, nextTask.id, {
            status: 'failed',
            lastError: vAction.reason,
            verificationStatus: 'failed',
          }),
          currentAction: null,
        };
        await this.logActivity({
          phase: 'error',
          level: 'error',
          title: `Visual task ${nextTask.id} failed`,
          detail: vAction.reason,
          taskId: nextTask.id,
          settings,
        });
        break;
      }

      if (vAction.action === 'complete') {
        this.state = {
          ...this.state,
          plan: updateTaskInPlan(this.state.plan ?? activeVisualPlan, nextTask.id, {
            status: 'completed',
            completedAt: Date.now(),
            actualResult: vAction.observation,
            evidence: [...(nextTask.evidence ?? []), `Visual observation: ${vAction.observation}`].slice(-8),
            verificationStatus: 'verified',
            resultSummary: vAction.reason,
          }),
          currentAction: null,
        };
        this.lastRecoveryFeedback = undefined;
        await this.logActivity({
          phase: 'verifying_result',
          level: 'success',
          title: `Visually verified task ${nextTask.id}`,
          detail: vAction.observation,
          taskId: nextTask.id,
          settings,
        });
        continue;
      }

      if (vAction.action === 'replan') {
        await this.emitViewportActivity({
          status: 'active',
          phase: 'recovering',
          label: 'Replanning visual strategy...',
        });
        const replanPrompt = buildVerificationReplanPrompt({
          objective: this.state.objective,
          plan: this.state.plan ?? activeVisualPlan,
          observation: this.state.lastObservation,
          failureSummary: vAction.reason,
          remainingGaps: [vAction.reason],
          instructions: this.state.parsedInstructions,
        });
        const replanRaw = await this.requestReasoning({
          prompt: replanPrompt,
          imageDataUrl: capture.dataUrl,
          settings,
          instructions: this.state.parsedInstructions,
          originForPreview: tabInfo?.url || 'browser-window',
          dataSummary: ['Visual replanning step'],
        });
        const replanObj = extractJsonFromText(replanRaw) as {
          tasks?: Array<Record<string, unknown>>;
          blocked?: boolean;
          reason?: string;
        } | null;
        if (replanObj?.tasks && replanObj.tasks.length > 0 && this.state.plan) {
          this.state = {
            ...this.state,
            plan: replaceRemainingTasks(
              this.state.plan,
              replanObj.tasks as Array<{
                id?: string;
                description: string;
                priority?: 'high' | 'medium' | 'low';
                dependencies?: string[];
                completionCriteria?: string;
              }>
            ),
            currentAction: null,
          };
          continue;
        }
      }

      if (vAction.action === 'open_tab' || vAction.action === 'navigate') {
        const navDecision = validateActionPolicy({
          rawAction: mappedAction,
          fallbackTaskId: nextTask.id,
          currentObservation: this.state.lastObservation,
          instructions: this.state.parsedInstructions,
          settings,
          objective: this.state.objective,
        });
        if (navDecision.requiresApproval) {
          const approvalId = makeId('appr');
          this.state = {
            ...this.state,
            status: 'waiting_approval',
            finalStatus: 'NEEDS_USER_APPROVAL',
            pendingApproval: {
              id: approvalId,
              taskId: nextTask.id,
              action: mappedAction,
              actionCategory: 'reversible',
              reason: navDecision.approvalReason ?? vAction.reason,
              targetUrl: vAction.url ?? 'browser-window',
              createdAt: Date.now(),
            },
          };
          await this.emitViewportActivity({
            status: 'waiting',
            phase: 'waiting',
            label: `Approval needed: ${vAction.action}`,
          });
          const approved = await this.waitForApprovalResolution(approvalId);
          if (!this.state || !approved) {
            if (this.state) {
              this.state = {
                ...this.state,
                status: 'paused',
                finalStatus: 'NEEDS_USER_APPROVAL',
                pendingApproval: null,
                blockerReason: 'Navigation declined by user.',
                currentAction: null,
              };
            }
            break;
          }
          this.state = {
            ...this.state,
            status: 'running',
            finalStatus: undefined,
            pendingApproval: null,
          };
        }

        const navEvt = describeActionEventText({
          actionType: vAction.action,
          url: vAction.url,
          objective: this.state.objective,
        });
        await this.emitExecutionEvent({
          type: navEvt.type,
          text: navEvt.text,
          taskId: nextTask.id,
        });
        const navRes = await this.deps.tabController.executeAction({
          tabId: this.state.targetTabId ?? 0,
          action: navDecision.action,
        });
        await this.recordActionOutcome(navDecision.action, navRes, settings);
        await this.deps.tabController.activateBrowserWindowForExecution(this.state.targetTabId);
        this.visualStepHistory = [
          ...this.visualStepHistory,
          `${vAction.action}(${vAction.url}) -> ${navRes.summary}`,
        ].slice(-12);
        this.lastRecoveryFeedback = undefined;
        continue;
      }

      if (vAction.action === 'request_approval' || isHighRiskVisualAction(vAction)) {
        const approvalId = makeId('appr');
        this.state = {
          ...this.state,
          status: 'waiting_approval',
          finalStatus: 'NEEDS_USER_APPROVAL',
          pendingApproval: {
            id: approvalId,
            taskId: nextTask.id,
            action: mappedAction,
            actionCategory: 'sensitive',
            reason: vAction.reason,
            targetUrl: tabInfo?.url ?? 'browser-window',
            createdAt: Date.now(),
          },
        };
        await this.emitViewportActivity({
          status: 'waiting',
          phase: 'waiting',
          label: `Approval needed: ${vAction.target}`,
        });
        await this.logActivity({
          phase: 'waiting_approval',
          level: 'warn',
          title: 'Approval required for sensitive visual action',
          detail: `${vAction.action} on "${vAction.target}": ${vAction.reason}`,
          taskId: nextTask.id,
          actionType: mappedAction.type,
          settings,
        });

        const approved = await this.waitForApprovalResolution(approvalId);
        if (!this.state) break;
        if (!approved) {
          this.state = {
            ...this.state,
            status: this.state.status === 'stopped' ? 'stopped' : 'paused',
            finalStatus:
              this.state.status === 'stopped' ? 'STOPPED_BY_USER' : 'NEEDS_USER_APPROVAL',
            pendingApproval: null,
            blockerReason: 'User declined approval for sensitive action.',
            currentAction: null,
          };
          break;
        }
        this.state = {
          ...this.state,
          status: 'running',
          finalStatus: undefined,
          pendingApproval: null,
        };
        await this.persistState();
        if (vAction.action === 'request_approval') {
          continue;
        }
      }

      const fingerprint = computeVisualActionFingerprint(vAction, capture);
      const nextHistory = [
        ...this.state.actionHistory,
        {
          taskId: nextTask.id,
          actionType: mappedAction.type,
          fingerprint,
          url: tabInfo?.url ?? capture.window?.title ?? 'browser-window',
          ok: true,
          timestamp: Date.now(),
        },
      ].slice(-100);
      const loopCheck = detectActionLoop(
        nextHistory,
        settings.agent.loopDetectionWindow,
        settings.agent.loopRepeatThreshold
      );
      if (loopCheck.detected) {
        this.state = {
          ...this.state,
          status: 'waiting_user_input',
          finalStatus: 'NEEDS_USER_INPUT',
          pendingUserInput: {
            id: makeId('input'),
            taskId: nextTask.id,
            kind: 'clarification',
            prompt: `${loopCheck.reason} How should the agent proceed?`,
            reason: vAction.observation,
            createdAt: Date.now(),
          },
          blockerReason: loopCheck.reason,
          currentAction: null,
        };
        await this.emitViewportActivity({
          status: 'waiting',
          phase: 'waiting',
          label: 'Paused: repeated visual action loop',
        });
        break;
      }

      const visualEvt = describeActionEventText({
        actionType: vAction.action,
        targetLabel: vAction.target,
        text: vAction.text,
        key: vAction.key,
        objective: this.state.objective,
      });
      await this.emitExecutionEvent({
        type: visualEvt.type,
        text: visualEvt.text,
        taskId: nextTask.id,
      });

      let outcome: Awaited<ReturnType<ComputerUseEngine['executeVisualAction']>>;
      try {
        outcome = await this.computerUse.executeVisualAction({
          action: vAction,
          capture,
          titleHint: tabInfo?.title ?? capture.window?.title,
          fastMode: useFastMode,
        });
      } catch (execErr) {
        const failureKind = classifyFailure(execErr).kind;
        if (failureKind === 'companion_disconnected' || failureKind === 'screen_unavailable') {
          await this.pauseForCompanionReconnect(nextTask.id, execErr, settings);
          break;
        }
        throw execErr;
      }

      this.lastVisualCapture = outcome.afterCapture;
      if (!outcome.screenChanged && ['click', 'double_click', 'type', 'press_key'].includes(vAction.action)) {
        this.visualNoChangeStreak += 1;
        this.lastRecoveryFeedback = `Previous visual ${vAction.action} on "${vAction.target}" caused negligible screen change. Switched to high-resolution careful mode; verify target position, scroll, or focus explicitly.`;
      } else {
        this.visualNoChangeStreak = 0;
        this.lastRecoveryFeedback = undefined;
      }

      this.visualStepHistory = [
        ...this.visualStepHistory,
        `${vAction.action}("${maskedVisual.target}") -> changed=${outcome.screenChanged} | obs=${vAction.observation.slice(0, 90)}`,
      ].slice(-12);

      const updatedTask = updateTaskInPlan(this.state.plan ?? activeVisualPlan, nextTask.id, {
        expectedResult: nextTask.expectedResult ?? vAction.expectedResult,
        actualResult: outcome.message,
        evidence: [
          ...(nextTask.evidence ?? []),
          `${vAction.action} on "${maskedVisual.target}" (change=${outcome.changeScore.toFixed(2)})`,
        ].slice(-8),
      });

      this.state = {
        ...this.state,
        plan: updatedTask,
        actionHistory: nextHistory,
        totalActionsExecuted: this.state.totalActionsExecuted + 1,
        visualActionCount: (this.state.visualActionCount ?? 0) + 1,
        lastScreenshotDataUrl:
          settings.agent.enableScreenshots && !vAction.isCredentialField
            ? outcome.afterCapture.dataUrl
            : this.state.lastScreenshotDataUrl,
        currentAction: null,
        updatedAt: Date.now(),
      };

      await this.logActivity({
        phase: 'mouse_keyboard_action',
        level: outcome.screenChanged ? 'success' : 'warn',
        title: outcome.message,
        detail: `Expected: ${vAction.expectedResult} (visual delta=${outcome.changeScore.toFixed(2)})`,
        taskId: nextTask.id,
        actionType: mappedAction.type,
        settings,
      });
    }
  }

  private async verifyFinalVisualObjective(settings: ExtensionSettings): Promise<void> {
    if (!this.state || !this.state.plan) return;
    const activePlan = this.state.plan;
    const tabInfo =
      typeof this.state.targetTabId === 'number'
        ? await chrome.tabs?.get?.(this.state.targetTabId).catch(() => null)
        : null;

    await this.emitExecutionEvent({
      type: 'verification_started',
      text: /\b(play|playback|video|youtube)\b/i.test(this.state.objective)
        ? 'Verifying playback...'
        : 'Verifying outcome visually...',
      taskId: 'verification',
    });

    const mediaCheck = await this.verifyMediaPlaybackIfRequired(
      this.state.objective,
      this.state.lastObservation
    );

    let completed: boolean;
    let summary: string;
    let remainingGaps: string[];
    let expectedResults: string[] = [];
    let actualResults: string[] = [];
    let evidence: string[] = [];

    try {
      const panelInsetPx = await this.deps.tabController
        .measureSidePanelInsetPx(this.state.targetTabId)
        .catch(() => 0);
      const freshCapture = await this.computerUse.captureObservation({
        titleHint: tabInfo?.title ?? this.lastVisualCapture?.window?.title,
        fastMode: false,
        focusFirst: false,
        sidePanelWidthPx: panelInsetPx,
      });
      this.lastVisualCapture = freshCapture;

      const verifyPrompt = buildVisualVerificationPromptText({
        objective: this.state.objective,
        plan: activePlan,
        capture: freshCapture,
        activeTabUrl: mediaCheck.observation?.url ?? tabInfo?.url,
        activeTabTitle:
          mediaCheck.observation?.media?.title ?? freshCapture.window?.title ?? tabInfo?.title,
        evidenceLog: this.visualStepHistory,
      });

      const verifyRaw = await this.requestReasoning({
        prompt: verifyPrompt,
        imageDataUrl: freshCapture.dataUrl,
        settings,
        instructions: this.state.parsedInstructions,
        originForPreview: tabInfo?.url || 'browser-window',
        dataSummary: ['Final visual verification screenshot'],
      });
      const parsed = parseVisualVerificationResponse(verifyRaw);
      const latestPlan = this.state?.plan ?? activePlan;
      remainingGaps = mediaCheck.playbackGap
        ? [mediaCheck.playbackGap, ...parsed.remainingGaps]
        : parsed.remainingGaps;
      completed =
        parsed.objectiveCompleted &&
        isPlanComplete(latestPlan) &&
        !mediaCheck.playbackGap;
      summary = parsed.summary;
      expectedResults =
        parsed.expectedResults.length > 0
          ? parsed.expectedResults
          : latestPlan.completionConditions;
      actualResults = parsed.actualResults;
      evidence =
        parsed.evidence.length > 0 ? parsed.evidence : this.visualStepHistory.slice(-6);

      const gapSig = remainingGaps.join('||').toLowerCase();
      const verificationAttempts = this.state?.verificationAttempts ?? 0;
      const limitsCheck = this.state
        ? checkExecutionLimits(this.state, settings.agent)
        : { exceeded: true };

      if (
        !completed &&
        remainingGaps.length > 0 &&
        verificationAttempts < 2 &&
        gapSig !== this.lastVerificationGapSignature &&
        !limitsCheck.exceeded &&
        !this.runAbortController?.signal.aborted &&
        this.state
      ) {
        this.lastVerificationGapSignature = gapSig;
        await this.emitViewportActivity({
          status: 'active',
          phase: 'recovering',
          label: 'Verification gaps found — replanning...',
        });
        this.state = {
          ...this.state,
          status: 'recovering',
          verificationAttempts: verificationAttempts + 1,
          recoveryNotes: [
            ...this.state.recoveryNotes,
            `Visual verification found gaps: ${remainingGaps.join('; ')}`,
          ].slice(-20),
        };
        const replanRaw = await this.requestReasoning({
          prompt: buildVerificationReplanPrompt({
            objective: this.state.objective,
            plan: latestPlan,
            observation: this.state.lastObservation,
            failureSummary: summary,
            remainingGaps,
            instructions: this.state.parsedInstructions,
          }),
          imageDataUrl: freshCapture.dataUrl,
          settings,
          instructions: this.state.parsedInstructions,
          originForPreview: tabInfo?.url || 'browser-window',
          dataSummary: ['Visual verification gap recovery replan'],
        });
        const replanObj = extractJsonFromText(replanRaw) as
          | { blocked?: boolean; reason?: string; tasks?: Array<Record<string, unknown>> }
          | null;
        if (replanObj && !replanObj.blocked && Array.isArray(replanObj.tasks) && replanObj.tasks.length > 0 && this.state) {
          this.state = {
            ...this.state,
            status: 'running',
            plan: replaceRemainingTasks(
              latestPlan,
              replanObj.tasks as Array<{
                id?: string;
                description: string;
                priority?: 'high' | 'medium' | 'low';
                dependencies?: string[];
                completionCriteria?: string;
              }>
            ),
          };
          await this.runVisualLoop();
          return;
        }
      }
    } catch (err) {
      const serialized = serializeError(err, 'AI');
      completed = false;
      summary = `Visual verification could not confirm completion (${serialized.message}).`;
      remainingGaps = [serialized.message];
    }

    if (!this.state) return;
    const planForUpdate = this.state.plan ?? activePlan;
    const verdict = buildTaskSpecificVerdict({
      objective: this.state.objective,
      completed,
      partial:
        !completed &&
        planForUpdate.tasks.some((t) => t.status === 'completed') &&
        remainingGaps.length > 0 &&
        Boolean(
          mediaCheck.observation?.media?.playing || (this.state.visualActionCount ?? 0) > 0
        ),
      aiSummary: summary,
      plan: planForUpdate,
      observation: mediaCheck.observation ?? this.state.lastObservation,
      actionHistory: this.state.actionHistory,
      remainingGaps,
      blockerReason: completed ? undefined : remainingGaps[0] ?? summary,
      tabObservations: this.state.tabObservations,
    });

    this.state = {
      ...this.state,
      status: completed ? 'completed' : 'paused',
      finalStatus: completed ? 'COMPLETED' : 'FAILED',
      completedAt: completed ? Date.now() : undefined,
      finalSummary: verdict.summary,
      finalVerification: {
        objectiveCompleted: completed,
        summary: verdict.summary,
        verdictStyle: verdict.verdictStyle,
        mediaVerified: Boolean(mediaCheck.observation?.media?.playing),
        expectedResults,
        actualResults,
        evidence,
        remainingGaps,
        recoveryHistory: this.state.recoveryNotes,
        verifiedAt: Date.now(),
      },
      blockerReason: completed ? undefined : verdict.summary,
      plan: {
        ...planForUpdate,
        status: completed ? 'completed' : planForUpdate.status,
      },
      currentTaskId: null,
      currentAction: null,
    };

    await this.emitExecutionEvent({
      type: completed ? 'task_completed' : 'task_failed',
      text: verdict.summary,
      taskId: 'verification',
      status: completed ? 'done' : 'error',
    });

    await this.logActivity({
      phase: completed ? 'completed' : 'recovering',
      level: completed ? 'success' : 'warn',
      title: completed ? 'Objective visually completed & verified' : 'Visual verification incomplete',
      detail: summary,
      settings,
    });

    if (completed && this.state) {
      await archiveAutonomousSession(this.state);
    }
  }

  public async submitUserInput(params: {
    value?: string;
    cancelled?: boolean;
    submitWithEnter?: boolean;
  }): Promise<AutonomousSessionState | null> {
    await this.hydrateOrReconcile();
    if (!this.state) return null;

    const pending = this.state.pendingUserInput;
    const settings = await loadSettings();

    if (params.cancelled) {
      await this.nativeBridge.releaseAll();
      this.state = {
        ...this.state,
        pendingUserInput: null,
        status: 'stopped',
        finalStatus: 'STOPPED_BY_USER',
        blockerReason: 'User cancelled input prompt.',
      };
      await this.persistState();
      return this.state;
    }

    if (pending?.kind === 'credential' && pending.secret) {
      const secretBuffer = typeof params.value === 'string' ? params.value : '';
      if (!secretBuffer) {
        throw new CodePilotError(
          'VALIDATION',
          'INVALID_CREDENTIAL_INPUT',
          'Masked credential input cannot be empty.'
        );
      }
      if (!this.lastVisualCapture) {
        this.lastVisualCapture = await this.computerUse.captureObservation({
          fastMode: false,
          focusFirst: true,
        });
      }
      try {
        await this.computerUse.executeMaskedSecretEntry({
          secretValue: secretBuffer,
          capture: this.lastVisualCapture,
          targetLocation: pending.targetLocation,
          titleHint: this.lastVisualCapture.window?.title,
          submitWithEnter: params.submitWithEnter ?? true,
        });
      } finally {
        params.value = undefined;
      }

      this.state = {
        ...this.state,
        pendingUserInput: null,
        blockerReason: undefined,
        finalStatus: undefined,
      };
      await this.logActivity({
        phase: 'mouse_keyboard_action',
        level: 'success',
        title: 'Entered masked user credential securely',
        detail: 'Secret credential typed into browser and discarded from memory (never logged or stored).',
        taskId: pending.taskId,
        settings,
      });
      return this.resume();
    }

    const userNote = typeof params.value === 'string' ? params.value.trim() : '';
    this.state = {
      ...this.state,
      pendingUserInput: null,
      blockerReason: undefined,
      finalStatus: undefined,
      recoveryNotes: userNote
        ? [...this.state.recoveryNotes, `User response: ${userNote}`].slice(-20)
        : this.state.recoveryNotes,
    };
    await this.logActivity({
      phase: 'understanding',
      level: 'info',
      title: 'Received user input — continuing task',
      settings,
    });
    return this.resume();
  }

  private async handleEngineError(err: unknown, settings: ExtensionSettings): Promise<void> {
    if (!this.state) return;

    const currentTaskId = this.state.currentTaskId ?? 'planning';
    const currentAttempts = (this.state.retryCounters[currentTaskId] ?? 0) + 1;
    const recovery = buildRecoveryPlan({
      err,
      attemptCount: currentAttempts,
      instructions: this.state.parsedInstructions,
    });

    if (recovery.kind === 'cancelled') {
      await this.emitViewportActivity({ status: 'idle', phase: 'idle', label: '' });
      if (this.state.status !== 'stopped') {
        this.state = { ...this.state, status: 'paused', currentAction: null };
        await this.persistState();
      }
      return;
    }

    let capturedScreenshot: string | undefined;
    if (
      recovery.kind === 'element_not_found' &&
      settings.agent.enableScreenshots &&
      typeof this.state.targetTabId === 'number'
    ) {
      capturedScreenshot = await this.deps.tabController.captureScreenshot(this.state.targetTabId);
    }

    let permissionUrl = this.state.permissionRequiredUrl;
    const serializedErr = serializeError(err, 'AGENT');
    if (serializedErr.code === 'PERMISSION_DENIED' && !permissionUrl) {
      if (typeof this.state.targetTabId === 'number') {
        const tabInfo = await chrome.tabs?.get?.(this.state.targetTabId).catch(() => null);
        permissionUrl = tabInfo?.url ?? this.state.lastObservation?.url;
      } else {
        permissionUrl = this.state.lastObservation?.url;
      }
    }

    const nextRetries = { ...this.state.retryCounters, [currentTaskId]: currentAttempts };
    this.state = {
      ...this.state,
      permissionRequiredUrl: permissionUrl,
      retryCounters: nextRetries,
      lastScreenshotDataUrl: capturedScreenshot ?? this.state.lastScreenshotDataUrl,
      recoveryNotes: [...this.state.recoveryNotes, recovery.userMessage].slice(-20),
    };

    if (recovery.recoverable && !recovery.shouldEscalateToUser && this.state.plan) {
      await this.emitViewportActivity({
        status: 'error',
        phase: 'error',
        label: `Recovering (${currentAttempts}): ${recovery.userMessage.slice(0, 42)}`,
      });
      const currentTaskObj = this.state.currentTaskId
        ? this.state.plan.tasks.find((t) => t.id === this.state?.currentTaskId)
        : undefined;
      this.state = {
        ...this.state,
        status: 'recovering',
        plan:
          this.state.currentTaskId && currentTaskObj
            ? updateTaskInPlan(this.state.plan, this.state.currentTaskId, {
                lastError: recovery.userMessage,
                recoveryHistory: [...(currentTaskObj.recoveryHistory ?? []), recovery.userMessage].slice(-10),
                retryPolicy: {
                  ...currentTaskObj.retryPolicy,
                  attempts: currentAttempts,
                },
              })
            : this.state.plan,
      };
      await this.logActivity({
        phase: 'recovering',
        level: 'warn',
        title: `Recovering (attempt ${currentAttempts})`,
        detail: recovery.userMessage,
        taskId: this.state.currentTaskId ?? undefined,
        settings,
      });

      this.lastRecoveryFeedback = recovery.feedbackForReasoning;
      if (this.lastFailureActionId !== currentTaskId) {
        this.lastFailureActionId = currentTaskId;
      }

      await new Promise((r) => setTimeout(r, recovery.backoffMs));
      if (!this.runAbortController?.signal.aborted && this.state.status === 'recovering') {
        this.state = { ...this.state, status: 'running' };
        await this.persistState();
        try {
          await this.runLoop();
        } catch (nestedErr) {
          await this.handleEngineError(nestedErr, settings);
        }
      }
      return;
    }

    // Escalate genuine blocker or exhausted retries to user
    await this.emitViewportActivity({
      status: 'error',
      phase: 'error',
      label: recovery.userMessage.slice(0, 56),
      autoHideMs: 3200,
    });
    const currentTaskForEsc =
      this.state.plan && this.state.currentTaskId
        ? this.state.plan.tasks.find((t) => t.id === this.state?.currentTaskId)
        : undefined;
    this.state = {
      ...this.state,
      status: 'paused',
      blockerReason: recovery.userMessage,
      currentAction: null,
      plan:
        this.state.plan && this.state.currentTaskId
          ? updateTaskInPlan(this.state.plan, this.state.currentTaskId, {
              status: 'blocked',
              lastError: recovery.userMessage,
              verificationStatus: 'failed',
              missingRequirements: [recovery.userMessage],
              recoveryHistory: [
                ...(currentTaskForEsc?.recoveryHistory ?? []),
                recovery.userMessage,
              ].slice(-10),
            })
          : this.state.plan,
    };

    await this.logActivity({
      phase: 'error',
      level: 'error',
      title: 'Execution paused — user attention needed',
      detail: recovery.userMessage,
      taskId: this.state.currentTaskId ?? undefined,
      settings,
    });
  }

  public async pause(): Promise<AutonomousSessionState | null> {
    if (!this.state) return null;
    this.runAbortController?.abort(new DOMException('Paused by user', 'AbortError'));
    void this.deps.geminiBridge.cancelPrompt(this.state.geminiTabId).catch(() => undefined);
    void this.nativeBridge.releaseAll().catch(() => undefined);
    this.scheduleKeepalive(false);
    await this.emitViewportActivity({ status: 'idle', phase: 'idle', label: '' });
    this.state = {
      ...this.state,
      status: 'paused',
      currentAction: null,
      updatedAt: Date.now(),
    };
    const settings = await loadSettings();
    await this.logActivity({
      phase: 'stopped',
      level: 'info',
      title: 'Execution paused by user',
      settings,
    });
    return this.state;
  }

  public async resume(): Promise<AutonomousSessionState | null> {
    await this.hydrateOrReconcile();
    if (!this.state) return null;

    if (this.state.status === 'completed' || this.state.status === 'stopped') {
      return this.state;
    }

    const settings = await loadSettings();
    this.runAbortController = new AbortController();

    const cps = this.state.checkpoints ?? [];
    const lastCp = cps[cps.length - 1];
    if (
      this.state.status === 'paused_ambiguous' ||
      (lastCp && lastCp.outcome === 'pending' && lastCp.consequential)
    ) {
      this.lastRecoveryFeedback =
        `IDEMPOTENCY / RECOVERY CHECK: Session paused around "${lastCp?.actionType ?? 'step'}" @ ${lastCp?.urlBefore ?? 'unknown URL'}. ` +
        'Inspect the current DOM and URL carefully before repeating any consequential action; if completionCriteria is already satisfied, return type="complete_task".';
    }

    // Unblock blocked tasks if user manually resolved blocker and clicked Resume
    let nextPlan = this.state.plan;
    if (nextPlan) {
      nextPlan = {
        ...nextPlan,
        tasks: nextPlan.tasks.map((t) =>
          t.status === 'blocked' ? { ...t, status: 'pending' } : t
        ),
      };
    }

    this.state = {
      ...this.state,
      pendingUserInput: null,
      status: nextPlan ? 'running' : 'planning',
      finalStatus: undefined,
      plan: nextPlan,
      blockerReason: undefined,
      updatedAt: Date.now(),
    };
    await this.logActivity({
      phase: 'understanding',
      level: 'info',
      title: 'Resuming execution',
      settings,
    });

    if (!this.loopRunning) {
      if (!this.state.plan) {
        void this.planAndRun(settings);
      } else if (this.state.executionMode === 'visual_computer_use') {
        this.loopRunning = true;
        this.scheduleKeepalive(true);
        void this.runVisualLoop()
          .catch((err) => this.handleEngineError(err, settings))
          .finally(() => {
            this.loopRunning = false;
            this.scheduleKeepalive(false);
          });
      } else {
        this.loopRunning = true;
        this.scheduleKeepalive(true);
        void this.runLoop()
          .catch((err) => this.handleEngineError(err, settings))
          .finally(() => {
            this.loopRunning = false;
            this.scheduleKeepalive(false);
          });
      }
    }

    return this.state;
  }

  public async retryCurrentTask(): Promise<AutonomousSessionState | null> {
    await this.hydrateOrReconcile();
    if (!this.state) return null;

    const taskId = this.state.currentTaskId;
    const nextRetries = { ...this.state.retryCounters };
    if (taskId) {
      delete nextRetries[taskId];
    }

    let nextPlan = this.state.plan;
    if (nextPlan && taskId) {
      nextPlan = updateTaskInPlan(nextPlan, taskId, {
        status: 'pending',
        lastError: undefined,
      });
    }

    this.state = {
      ...this.state,
      plan: nextPlan,
      retryCounters: nextRetries,
      blockerReason: undefined,
      permissionRequiredUrl: undefined,
    };
    return this.resume();
  }

  public async emergencyStop(reason = 'Emergency stop triggered by user.'): Promise<AutonomousSessionState | null> {
    this.runAbortController?.abort(new DOMException(reason, 'AbortError'));
    this.deps.aiClient.cancelAll();
    void this.deps.geminiBridge.cancelPrompt(this.state?.geminiTabId).catch(() => undefined);
    void this.nativeBridge.emergencyStop().catch(() => undefined);
    this.scheduleKeepalive(false);

    if (!this.state) {
      await this.hydrateOrReconcile();
    }
    if (!this.state) return null;

    await this.emitViewportActivity({ status: 'idle', phase: 'idle', label: '' });
    const settings = await loadSettings();
    this.state = {
      ...this.state,
      status: 'stopped',
      finalStatus: 'STOPPED_BY_USER',
      pendingApproval: null,
      pendingUserInput: null,
      pendingContextPreview: null,
      pendingProviderFallback: null,
      currentAction: null,
      blockerReason: reason,
      completedAt: Date.now(),
    };
    await this.logActivity({
      phase: 'stopped',
      level: 'warn',
      title: 'Emergency stop executed',
      detail: reason,
      settings,
    });
    await archiveAutonomousSession(this.state);
    return this.state;
  }

  public async clearSession(): Promise<void> {
    await this.emergencyStop('Session cleared by user.');
    this.state = null;
    this.lastRecoveryFeedback = undefined;
    await clearAutonomousState();
  }
}
