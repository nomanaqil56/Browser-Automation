import { parseAgentMarkdown } from '@/agent/agent-md-parser';
import { validateActionPolicy } from '@/agent/action-validator';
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
import type { GeminiWebBridge } from '@/gemini/gemini-bridge';
import {
  buildFinalVerificationPrompt,
  buildNextActionPrompt,
  buildPlanningPrompt,
} from '@/gemini/gemini-prompts';
import {
  parseActionFromGeminiResponse,
  parsePlanFromGeminiResponse,
  parseVerificationFromGeminiResponse,
} from '@/gemini/gemini-response-parser';
import { MAX_AGENT_ACTIVITY_LOGS } from '@/shared/constants';
import { CodePilotError } from '@/shared/errors';
import type {
  ActionExecutionResult,
  ActivityLogEntry,
  ActivityPhase,
  AgentInstructions,
  AutonomousSessionState,
  ExecutionCheckpoint,
  ExecutionPlan,
  ExtensionSettings,
  InsertCodeResult,
  PageObservation,
  ProposedAction,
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
      saved.status === 'recovering'
    ) {
      // Service worker restarted mid-execution: reconcile honestly and ask user before resuming
      let geminiMessage = '';
      try {
        const settings = await loadSettings();
        if (settings.ai.mode === 'gemini_web') {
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
          if (lastCp.outcome === 'pending' && (currentObs.url !== lastCp.urlBefore || currentObs.domSignature !== lastCp.domSignatureBefore)) {
            reconciliationNote = `Observed page change since checkpoint (${lastCp.actionType ?? 'step'} may have already taken effect).`;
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
        status: 'paused_ambiguous',
        blockerReason:
          reconciliationNote ||
          'Extension restarted while a task was active. Inspect browser state and click Resume to continue safely.',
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
        chrome.alarms.create(KEEPALIVE_ALARM_NAME, { periodInMinutes: 0.4 });
      } catch {
        // Ignore in test environments
      }
    } else {
      void chrome.alarms.clear(KEEPALIVE_ALARM_NAME).catch(() => undefined);
    }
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

    if (params.settings.ai.mode === 'gemini_web' && needsPreview) {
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

    if (params.settings.ai.mode === 'gemini_web') {
      const preferredTab =
        this.state.geminiTabId ?? params.settings.ai.geminiWeb.preferredTabId;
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
    }

    // Secondary configured OpenAI-compatible AI provider (LM Studio or Cloud API)
    const aiRes = await this.deps.aiClient.complete({
      requestId: makeId('agent-ai'),
      aiSettings: params.settings.ai,
      messages: [
        {
          role: 'system',
          content:
            'You are an autonomous browser agent planner and step reasoner. Always respond with valid JSON matching the requested schema.',
        },
        { role: 'user', content: params.prompt },
      ],
      stream: false,
      signal: this.runAbortController?.signal,
    });
    if (this.state) {
      this.state = { ...this.state, lastSuccessfulResponseAt: Date.now() };
    }
    return aiRes.content;
  }

  private contextPreviewResolver: ((approved: boolean) => void) | null = null;
  private approvalResolver: ((approved: boolean) => void) | null = null;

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
      if (typeof targetTabId === 'number') {
        const result = await this.deps.tabController.executeAction({
          tabId: targetTabId,
          action,
          insertCodeViaMainWorld: this.deps.insertCodeViaMainWorld,
          enableScreenshots: settings.agent.enableScreenshots,
        });
        await this.recordActionOutcome(action, result, settings);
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

    const targetTab = await this.deps.tabController.resolveTargetTab(params.targetTabId);
    const resolvedTargetTabId = targetTab.id ?? null;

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
      activityLog: [],
      actionHistory: [],
      checkpoints: [],
      retryCounters: {},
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

    if (params.startUrl && typeof resolvedTargetTabId === 'number') {
      const navAction: ProposedAction = {
        actionId: makeId('act'),
        taskId: 'task-000',
        type: 'navigate',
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
        await this.deps.tabController.navigateTab(resolvedTargetTabId, params.startUrl);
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
      // Check Gemini readiness before planning
      if (settings.ai.mode === 'gemini_web') {
        await this.logActivity({
          phase: 'connecting_gemini',
          level: 'info',
          title: 'Connecting to Gemini browser session',
          settings,
        });
        const gStatus = await this.deps.geminiBridge.checkStatus(this.state.geminiTabId);
        if (!gStatus.authenticated || !gStatus.interfaceReady) {
          throw new CodePilotError(
            'GEMINI',
            gStatus.errorCode ?? 'GEMINI_AUTH_REQUIRED',
            gStatus.errorMessage ?? 'Gemini browser session is not ready.'
          );
        }
        this.state = { ...this.state, geminiTabId: gStatus.tabId };
      }

      // Inspect initial target page observation
      let initialObservation: PageObservation | null = null;
      if (typeof this.state.targetTabId === 'number') {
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
          this.state = { ...this.state, lastObservation: initialObservation };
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
        const fallbackTab = await this.deps.tabController.resolveTargetTab(null);
        this.state = { ...this.state, targetTabId: fallbackTab.id ?? null };
      }

      await this.logActivity({
        phase: 'inspecting_page',
        level: 'info',
        title: `Inspecting webpage for ${nextTask.id}`,
        detail: nextTask.description,
        taskId: nextTask.id,
        settings,
      });

      const observation = await this.deps.tabController.observePage(
        this.state.targetTabId!,
        this.state.parsedInstructions.aiCommunicationRules.maxContextChars
      );
      this.state = { ...this.state, lastObservation: observation };
      await this.persistState();

      if (this.state.status !== 'running' || this.runAbortController?.signal.aborted) break;

      // 2. THINK (consult Gemini / AI provider for next single validated action)
      await this.logActivity({
        phase: 'connecting_gemini',
        level: 'info',
        title: `Requesting next step for ${nextTask.id}`,
        taskId: nextTask.id,
        settings,
      });

      if (!this.state.plan) break;
      const stepPrompt = buildNextActionPrompt({
        objective: this.state.objective,
        instructions: this.state.parsedInstructions,
        plan: this.state.plan,
        currentTask: nextTask,
        observation,
        recentHistory: this.state.actionHistory,
        lastResult: this.state.lastSuccessfulAction,
        recoveryFeedback: this.lastRecoveryFeedback,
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
        this.state = {
          ...this.state,
          plan: updateTaskInPlan(currentPlan, nextTask.id, {
            status: 'completed',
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
        this.state = {
          ...this.state,
          status: 'failed',
          blockerReason: action.resultNote ?? action.rationale,
          plan: updateTaskInPlan(currentPlan, nextTask.id, {
            status: 'failed',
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
        this.state = {
          ...this.state,
          status: 'waiting_approval',
          pendingApproval: {
            id: approvalId,
            taskId: nextTask.id,
            action,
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
        consequential: ['click', 'type', 'press_key', 'navigate', 'insert_code', 'select_option'].includes(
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
        tabId: this.state.targetTabId!,
        action,
        insertCodeViaMainWorld: this.deps.insertCodeViaMainWorld,
        enableScreenshots: settings.agent.enableScreenshots,
      });

      // 5. VERIFY & RECORD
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

    this.state = {
      ...this.state,
      actionHistory: [...this.state.actionHistory, historyEntry].slice(-100),
      checkpoints: updatedCheckpoints,
      totalActionsExecuted: this.state.totalActionsExecuted + 1,
      retryCounters: nextRetries,
      lastSuccessfulAction: result.ok ? result : this.state.lastSuccessfulAction,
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
    });

    let completed = isPlanComplete(activePlan);
    let summary = 'All planned tasks completed.';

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
    } catch {
      // If verification prompt fails after all tasks succeeded, report honest task completion summary
    }

    if (!this.state) return;
    const planForUpdate = this.state.plan ?? activePlan;

    this.state = {
      ...this.state,
      status: completed ? 'completed' : 'paused',
      completedAt: completed ? Date.now() : undefined,
      finalSummary: summary,
      blockerReason: completed ? undefined : summary,
      plan: {
        ...planForUpdate,
        status: completed ? 'completed' : planForUpdate.status,
      },
      currentTaskId: null,
      currentAction: null,
    };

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
      if (this.state.status !== 'stopped') {
        this.state = { ...this.state, status: 'paused', currentAction: null };
        await this.persistState();
      }
      return;
    }

    const nextRetries = { ...this.state.retryCounters, [currentTaskId]: currentAttempts };
    this.state = {
      ...this.state,
      retryCounters: nextRetries,
      recoveryNotes: [...this.state.recoveryNotes, recovery.userMessage].slice(-20),
    };

    if (recovery.recoverable && !recovery.shouldEscalateToUser && this.state.plan) {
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

    const settings = await loadSettings();
    this.state = {
      ...this.state,
      status: 'stopped',
      pendingApproval: null,
      pendingContextPreview: null,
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
