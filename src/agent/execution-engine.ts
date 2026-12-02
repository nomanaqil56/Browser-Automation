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
import { buildRecoveryPlan } from '@/agent/recovery-engine';
import { checkExecutionLimits, computeActionFingerprint, detectActionLoop } from '@/agent/safety-guardrails';
import type { AIClient } from '@/ai/ai-client';
import type { BrowserTabController } from '@/browser/tab-controller';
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
  PageObservation,
  PendingProviderFallback,
  ProposedAction,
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
  insertCodeViaMainWorld?: (tabId: number, code: string) => Promise<InsertCodeResult | null>;
  onStateChange?: (state: AutonomousSessionState) => void;
}

export class AutonomousExecutionEngine {
  private readonly deps: ExecutionEngineDeps;
  private state: AutonomousSessionState | null = null;
  private loopRunning = false;
  private runAbortController: AbortController | null = null;
  private lastRecoveryFeedback: string | undefined;
  private lastFailureActionId = '';
  private lastVerificationGapSignature = '';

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

  constructor(deps: ExecutionEngineDeps) {
    this.deps = deps;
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
    prompt: string
  ): Promise<string> {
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
            'You are an autonomous browser agent planner and step reasoner. Always respond with valid JSON matching the requested schema.',
        },
        { role: 'user', content: prompt },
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
          dataSummary: params.dataSummary,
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
        return this.completeWithAiClient(params.settings, approvedFallback, params.prompt);
      }
    }

    // Secondary configured OpenAI-compatible AI provider (LM Studio or Cloud API)
    return this.completeWithAiClient(
      params.settings,
      currentMode === 'cloud' ? 'cloud' : 'local',
      params.prompt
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
      await this.runLoop();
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
    this.runAbortController = new AbortController();

    this.state = {
      sessionId,
      objective: params.objective.trim(),
      status: 'planning',
      agentMdSource: agentMd,
      parsedInstructions,
      targetTabId: resolvedTargetTabId,
      geminiTabId: resolvedGeminiTabId,
      plan: null,
      currentTaskId: null,
      currentAction: null,
      pendingApproval: null,
      pendingContextPreview: null,
      pendingProviderFallback: null,
      activeReasoningMode: settings.ai.mode,
      activityLog: [],
      actionHistory: [],
      checkpoints: [],
      tabObservations: {},
      retryCounters: {},
      verificationAttempts: 0,
      totalActionsExecuted: 0,
      totalGeminiRequests: 0,
      lastObservation: null,
      lastSuccessfulAction: null,
      recoveryNotes: [],
      createdAt: now,
      updatedAt: now,
      startedAt: now,
    };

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

      // Inspect initial target page observation
      let initialObservation: PageObservation | null = null;
      if (typeof this.state.targetTabId === 'number') {
        await this.emitViewportActivity({
          status: 'active',
          phase: 'inspecting',
          label: 'Inspecting active browser tab...',
        });
        await this.logActivity({
          phase: 'inspecting_page',
          level: 'info',
          title: 'Inspecting active browser tab',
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
      await this.logActivity({
        phase: 'planning',
        level: 'success',
        title: `Plan ready (${readyPlan.tasks.length} tasks)`,
        detail: readyPlan.tasks.map((t) => `${t.id}: ${t.description}`).join(' | '),
        settings,
      });

      await this.runLoop();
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

      await this.emitViewportActivity({
        status: 'active',
        phase: 'inspecting',
        label: `Inspecting page for ${nextTask.id}...`,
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
      await this.emitViewportActivity({
        status: 'active',
        phase: 'analyzing',
        label: `Analyzing next step for ${nextTask.id}...`,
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

      const activityPhase =
        action.type === 'click'
          ? 'clicking'
          : action.type === 'type'
            ? 'typing'
            : action.type === 'scroll'
              ? 'scrolling'
              : action.type === 'navigate' || action.type === 'open_tab'
                ? 'navigating'
                : action.type === 'read_page' || action.type === 'inspect_elements'
                  ? 'inspecting'
                  : 'executing';
      const targetHint =
        action.target?.accessibleName ??
        action.target?.label ??
        action.target?.text ??
        action.url ??
        action.type;
      await this.emitViewportActivity({
        status: 'active',
        phase: activityPhase,
        label: `${action.type}: ${String(targetHint).slice(0, 42)}`,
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
      await this.emitViewportActivity({
        status: 'active',
        phase: 'verifying',
        label: `Verifying ${action.type} result...`,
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

    await this.emitViewportActivity({
      status: 'active',
      phase: 'verifying',
      label: 'Verifying final objective completion...',
    });
    await this.logActivity({
      phase: 'verifying_result',
      level: 'info',
      title: 'Verifying final objective completion',
      settings,
    });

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
      completed = parsed.objectiveCompleted && isPlanComplete(latestPlan);
      summary = parsed.summary;
      remainingGaps = parsed.remainingGaps;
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

    this.state = {
      ...this.state,
      status: completed ? 'completed' : 'paused',
      completedAt: completed ? Date.now() : undefined,
      finalSummary: summary,
      finalVerification: {
        objectiveCompleted: completed,
        summary,
        expectedResults,
        actualResults,
        evidence,
        remainingGaps,
        recoveryHistory: this.state.recoveryNotes,
        verifiedAt: Date.now(),
      },
      blockerReason: completed ? undefined : summary,
      plan: {
        ...planForUpdate,
        status: completed ? 'completed' : planForUpdate.status,
      },
      currentTaskId: null,
      currentAction: null,
    };

    await this.emitViewportActivity(
      completed
        ? {
            status: 'completed',
            phase: 'completed',
            label: 'Objective verified complete',
            autoHideMs: 1800,
          }
        : { status: 'error', phase: 'error', label: 'Verification requires review', autoHideMs: 3200 }
    );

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
      status: nextPlan ? 'running' : 'planning',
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
      pendingApproval: null,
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
