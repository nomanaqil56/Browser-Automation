import { useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  BookOpen,
  Bug,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  Loader2,
  OctagonX,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  TerminalSquare,
  Trash2,
  XCircle,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '@/shared/constants';
import type {
  AutonomousSessionState,
  BrowserTabInfo,
  ChatMessage,
  ConnectionStatusInfo,
  ExecutionOutputResult,
  ExtractedProblem,
  GeminiTabStatus,
  NativeCompanionStatus,
  PageContextSnapshot,
  ProviderAvailabilityInfo,
  SupportedLanguage,
} from '@/shared/types';
import { DebugPanel } from '../components/DebugPanel';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { ProblemCard } from '../components/ProblemCard';

interface DashboardPageProps {
  pageContext: PageContextSnapshot | null;
  problem: ExtractedProblem | null;
  selectedLanguage: SupportedLanguage;
  workspaceCode: string;
  chatMessages: ChatMessage[];
  connectionStatus: ConnectionStatusInfo;
  geminiStatus: GeminiTabStatus | null;
  companionStatus?: NativeCompanionStatus | null;
  providerAvailability: ProviderAvailabilityInfo | null;
  browserTabs: BrowserTabInfo[];
  selectedTargetTabId: number | null;
  agentState: AutonomousSessionState | null;
  isReadingPage: boolean;
  isGenerating: boolean;
  onSelectTargetTab: (tabId: number | null) => void;
  onRefreshTabs: () => Promise<unknown>;
  onCheckGemini: () => Promise<unknown>;
  onOpenGeminiTab: () => Promise<void>;
  onSwitchToLocalProvider?: (modelId?: string) => Promise<void>;
  onOpenAgentMd: () => void;
  onStartAgentTask: (params: { objective: string; startUrl?: string }) => Promise<unknown>;
  onSendChatMessage: (text: string) => Promise<void>;
  onRegenerateChat: () => Promise<void>;
  onStopChatGeneration: () => Promise<void>;
  onOpenCodeInWorkspace: (code: string) => void;
  onPauseAgent: () => Promise<void>;
  onResumeAgent: () => Promise<void>;
  onStopAgent: () => Promise<void>;
  onRetryAgent: () => Promise<void>;
  onClearAgentSession: () => Promise<void>;
  onResolveApproval: (approved: boolean) => Promise<void>;
  onResolveContextPreview: (approved: boolean) => Promise<void>;
  onResolveProviderFallback?: (approved: boolean) => Promise<void>;
  onSubmitUserInput?: (params: {
    value?: string;
    cancelled?: boolean;
    submitWithEnter?: boolean;
  }) => Promise<void>;
  onRefreshCompanion?: (verifyCapture?: boolean) => Promise<unknown>;
  onReadProblem: () => Promise<void>;
  onSelectLanguage: (lang: SupportedLanguage) => Promise<void>;
  onSaveProblem: (problem: ExtractedProblem) => Promise<void>;
  onGenerateSolution: () => Promise<void>;
  onExplainSolution: () => Promise<void>;
  onRunDebug: (params: {
    code: string;
    compilerOutput: string;
    runtimeErrors: string;
    expectedOutput: string;
    actualOutput: string;
  }) => Promise<void>;
  onPullEditorCode: () => Promise<string | null>;
  onRefreshExecutionOutput: () => Promise<ExecutionOutputResult | null>;
  onGrantSitePermission: (overrideUrl?: string) => Promise<void>;
  onTestConnection: () => Promise<void>;
  theme: 'dark' | 'light';
}

function getAgentStatusChip(
  status: AutonomousSessionState['status'] | undefined,
  isDark: boolean
): {
  label: string;
  classes: string;
  pulse?: boolean;
} {
  switch (status) {
    case 'running':
      return {
        label: 'Running',
        pulse: true,
        classes: isDark
          ? 'border-white/40 bg-white text-zinc-950'
          : 'border-zinc-900 bg-zinc-900 text-white',
      };
    case 'planning':
      return {
        label: 'Planning',
        pulse: true,
        classes: isDark
          ? 'border-zinc-500 bg-zinc-800 text-white'
          : 'border-zinc-700 bg-zinc-200 text-zinc-950',
      };
    case 'recovering':
      return {
        label: 'Recovering',
        pulse: true,
        classes: isDark
          ? 'border-zinc-500 bg-zinc-900 text-zinc-100'
          : 'border-zinc-500 bg-zinc-200 text-zinc-900',
      };
    case 'waiting_approval':
    case 'waiting_context_preview':
    case 'waiting_provider_fallback':
    case 'paused_ambiguous':
      return {
        label: 'Needs Input',
        classes: isDark
          ? 'border-white/50 bg-zinc-900 text-white'
          : 'border-zinc-800 bg-zinc-100 text-zinc-950',
      };
    case 'waiting_user_input':
      return {
        label: 'Input Needed',
        pulse: true,
        classes: isDark
          ? 'border-white/50 bg-zinc-900 text-zinc-100'
          : 'border-zinc-800 bg-zinc-100 text-zinc-950',
      };
    case 'paused':
      return {
        label: 'Paused',
        classes: isDark
          ? 'border-zinc-700 bg-zinc-900 text-zinc-300'
          : 'border-zinc-300 bg-zinc-100 text-zinc-700',
      };
    case 'completed':
      return {
        label: 'Completed',
        classes: isDark
          ? 'border-zinc-400/50 bg-zinc-800 text-white'
          : 'border-zinc-800 bg-zinc-900 text-white',
      };
    case 'stopped':
      return {
        label: 'Stopped',
        classes: isDark
          ? 'border-zinc-700 bg-zinc-950 text-zinc-400'
          : 'border-zinc-300 bg-zinc-100 text-zinc-600',
      };
    case 'failed':
      return {
        label: 'Failed',
        classes: isDark
          ? 'border-zinc-600 bg-zinc-950 text-zinc-200'
          : 'border-zinc-500 bg-zinc-200 text-zinc-900',
      };
    default:
      return {
        label: 'Idle',
        classes: isDark
          ? 'border-zinc-800 bg-zinc-900/70 text-zinc-500'
          : 'border-zinc-200 bg-zinc-100 text-zinc-500',
      };
  }
}

export function DashboardPage({
  pageContext,
  problem,
  selectedLanguage,
  workspaceCode,
  chatMessages,
  connectionStatus,
  geminiStatus,
  companionStatus,
  providerAvailability,
  browserTabs,
  selectedTargetTabId,
  agentState,
  isReadingPage,
  isGenerating,
  onSelectTargetTab,
  onRefreshTabs,
  onCheckGemini,
  onOpenGeminiTab,
  onSwitchToLocalProvider,
  onOpenAgentMd,
  onStartAgentTask,
  onSendChatMessage,
  onRegenerateChat,
  onStopChatGeneration,
  onOpenCodeInWorkspace,
  onPauseAgent,
  onResumeAgent,
  onStopAgent,
  onRetryAgent,
  onClearAgentSession,
  onResolveApproval,
  onResolveContextPreview,
  onResolveProviderFallback,
  onSubmitUserInput,
  onRefreshCompanion,
  onReadProblem,
  onSelectLanguage,
  onSaveProblem,
  onGenerateSolution,
  onExplainSolution,
  onRunDebug,
  onPullEditorCode,
  onRefreshExecutionOutput,
  onGrantSitePermission,
  onTestConnection,
  theme,
}: DashboardPageProps) {
  const [taskInput, setTaskInput] = useState('');
  const [composerMode, setComposerMode] = useState<'agent' | 'chat'>('agent');
  const [startUrlInput, setStartUrlInput] = useState('');
  const [showComposerOptions, setShowComposerOptions] = useState(false);
  const [showPlanDrawer, setShowPlanDrawer] = useState(true);
  const [showCodingTools, setShowCodingTools] = useState(false);
  const [showDebugPanel, setShowDebugPanel] = useState(false);
  const [inspectedTaskId, setInspectedTaskId] = useState<string | null>(null);
  const [activityView, setActivityView] = useState<'feed' | 'timeline'>('feed');
  const [userInputValue, setUserInputValue] = useState('');
  const [copiedInstallCmd, setCopiedInstallCmd] = useState(false);
  const isDark = theme === 'dark';

  const cardCls = `rounded-xl border p-3 transition-colors ${
    isDark ? 'border-zinc-800 bg-zinc-900/70' : 'border-zinc-200 bg-white'
  }`;

  const inputCls = `w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none transition-colors ${
    isDark
      ? 'border-zinc-800 bg-zinc-950 text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500'
      : 'border-zinc-300 bg-white text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-600'
  }`;

  const mutedText = isDark ? 'text-zinc-400' : 'text-zinc-500';
  const subtleBtn = `inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:opacity-40 ${
    isDark
      ? 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:border-zinc-700 hover:bg-zinc-800'
      : 'border-zinc-200 bg-white text-zinc-800 hover:bg-zinc-100'
  }`;
  const primaryBtn = `inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors disabled:opacity-40 ${
    isDark
      ? 'bg-white text-zinc-950 hover:bg-zinc-200'
      : 'bg-zinc-900 text-white hover:bg-zinc-800'
  }`;

  const needsSitePermission =
    pageContext?.error && /permission|access/i.test(pageContext.error);

  const tasks = agentState?.plan?.tasks ?? [];
  const completedCount = tasks.filter(
    (t) => t.status === 'completed' || t.status === 'skipped'
  ).length;
  const failedCount = tasks.filter((t) => t.status === 'failed' || t.status === 'blocked').length;
  const pendingCount = tasks.filter(
    (t) => t.status === 'pending' || t.status === 'in_progress'
  ).length;
  const progressPct = tasks.length > 0 ? Math.round((completedCount / tasks.length) * 100) : 0;

  const isRunning =
    agentState?.status === 'running' ||
    agentState?.status === 'planning' ||
    agentState?.status === 'recovering';
  const isPausedOrWaiting =
    agentState?.status === 'paused' ||
    agentState?.status === 'paused_ambiguous' ||
    agentState?.status === 'waiting_approval' ||
    agentState?.status === 'waiting_user_input' ||
    agentState?.status === 'waiting_context_preview' ||
    agentState?.status === 'waiting_provider_fallback';

  const statusChip = getAgentStatusChip(agentState?.status, isDark);
  const nonGeminiTabs = browserTabs.filter((t) => !t.isGemini);

  const handleSubmit = async () => {
    const trimmed = taskInput.trim();
    if (!trimmed) return;
    if (composerMode === 'chat') {
      if (isGenerating) return;
      setTaskInput('');
      await onSendChatMessage(trimmed);
      return;
    }
    if (isRunning) return;
    setTaskInput('');
    await onStartAgentTask({
      objective: trimmed,
      startUrl: startUrlInput.trim() || undefined,
    });
  };

  const geminiHeadline =
    connectionStatus.mode === 'gemini_web'
      ? geminiStatus?.authenticated && geminiStatus?.interfaceReady
        ? 'Gemini Web Session Ready'
        : geminiStatus?.state === 'unauthenticated'
          ? 'Gemini Sign-In Required'
          : geminiStatus?.state === 'tab_not_found'
            ? 'No Open Gemini Tab'
            : geminiStatus?.state === 'blocked_captcha'
              ? 'Gemini CAPTCHA Verification Needed'
              : geminiStatus?.state === 'ui_changed'
                ? 'Gemini Interface Changed'
                : 'Gemini Status Unverified'
      : `Reasoning Engine: ${connectionStatus.mode.toUpperCase()} (${connectionStatus.state})`;

  const isGeminiReady =
    connectionStatus.mode === 'gemini_web'
      ? Boolean(geminiStatus?.authenticated && geminiStatus?.interfaceReady)
      : connectionStatus.state === 'connected';

  const showCodingSection = showCodingTools || Boolean(problem) || pageContext?.platform === 'guvi';
  const liveLabel =
    agentState?.viewportActivity?.label ||
    (agentState?.currentAction
      ? `${agentState.currentAction.type} — ${agentState.currentAction.rationale}`
      : agentState?.activityLog?.[agentState.activityLog.length - 1]?.title) ||
    'Preparing execution...';

  return (
    <div className="flex h-full flex-col">
      {/* Minimal Live Context & Connection Bar */}
      <div
        className={`shrink-0 border-b px-3.5 py-2 space-y-1.5 ${
          isDark ? 'border-zinc-800/90 bg-zinc-950/90' : 'border-zinc-200 bg-zinc-50/80'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <Globe className={`h-3.5 w-3.5 shrink-0 ${mutedText}`} />
            <select
              aria-label="Target Browser Tab"
              value={selectedTargetTabId ?? ''}
              onChange={(e) => {
                const val = e.target.value ? Number.parseInt(e.target.value, 10) : null;
                onSelectTargetTab(val);
                if (val !== null) {
                  void onReadProblem();
                }
              }}
              className={`min-w-0 flex-1 truncate bg-transparent text-[11px] font-medium outline-none cursor-pointer ${
                isDark ? 'text-zinc-200' : 'text-zinc-800'
              }`}
            >
              {nonGeminiTabs.length === 0 ? (
                <option value="" className={isDark ? 'bg-zinc-950' : 'bg-white'}>
                  {pageContext?.title || 'Active webpage tab'}
                </option>
              ) : (
                nonGeminiTabs.map((t) => {
                  let host: string;
                  try {
                    host = new URL(t.url).hostname;
                  } catch {
                    host = t.url;
                  }
                  return (
                    <option key={t.id} value={t.id} className={isDark ? 'bg-zinc-950' : 'bg-white'}>
                      {t.title.slice(0, 38)} ({host})
                    </option>
                  );
                })
              )}
            </select>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void onRefreshTabs()}
              title="Refresh Browser Tabs"
              className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${
                isDark
                  ? 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                  : 'text-zinc-600 hover:bg-zinc-200'
              }`}
            >
              Refresh Tabs
            </button>
          </div>
        </div>

        {/* Quiet Provider Readiness Line */}
        <div
          className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
            isGeminiReady
              ? isDark
                ? 'border-zinc-800 bg-zinc-900/50 text-zinc-300'
                : 'border-zinc-200 bg-white text-zinc-700'
              : isDark
                ? 'border-zinc-600 bg-zinc-900 text-zinc-100'
                : 'border-zinc-400 bg-white text-zinc-900'
          }`}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-medium truncate">
              <span
                className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                  isGeminiReady
                    ? isDark
                      ? 'bg-zinc-100'
                      : 'bg-zinc-900'
                    : isDark
                      ? 'bg-zinc-500'
                      : 'bg-zinc-400'
                }`}
              />
              <span className="truncate">{geminiHeadline}</span>
            </div>
            {geminiStatus?.errorMessage && connectionStatus.mode === 'gemini_web' && !isGeminiReady && (
              <p className={`text-[10px] truncate ${mutedText}`}>{geminiStatus.errorMessage}</p>
            )}
            <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[10px]">
              {companionStatus && (
                <button
                  type="button"
                  onClick={() => void onRefreshCompanion?.(false)}
                  title={companionStatus.lastError ?? 'Check Windows Native Desktop Companion'}
                  className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 border transition-colors ${
                    companionStatus.connected
                      ? isDark
                        ? 'border-zinc-700 bg-zinc-950 text-zinc-200'
                        : 'border-zinc-300 bg-zinc-100 text-zinc-800'
                      : isDark
                        ? 'border-zinc-800 bg-zinc-950/60 text-zinc-400'
                        : 'border-zinc-200 bg-zinc-50 text-zinc-500'
                  }`}
                >
                  <span>
                    {companionStatus.connected ? 'Visual OS Companion Ready' : 'Companion Offline (DOM Fallback)'}
                  </span>
                </button>
              )}
              {providerAvailability?.activeSupportsVision === false && (
                <span
                  title={providerAvailability.visionReason}
                  className={`inline-flex items-center rounded border px-1.5 py-0.5 ${
                    isDark
                      ? 'border-zinc-600 bg-zinc-900 text-zinc-200'
                      : 'border-zinc-400 bg-zinc-100 text-zinc-800'
                  }`}
                >
                  Text-Only Model ({providerAvailability.recommendedVisionModel ?? 'Enable Vision'})
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void onCheckGemini().then(() => onTestConnection())}
              title="Verify AI / Gemini Connection"
              className={`rounded border px-2 py-0.5 text-[10px] transition-colors ${
                isDark
                  ? 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                  : 'border-zinc-300 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
              }`}
            >
              Verify
            </button>
            {connectionStatus.mode === 'gemini_web' && (
              <button
                type="button"
                onClick={() => void onOpenGeminiTab()}
                title="Open or focus Gemini tab"
                className={`inline-flex items-center gap-0.5 rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                  isGeminiReady
                    ? isDark
                      ? 'border border-zinc-700 bg-zinc-950 text-zinc-300 hover:bg-zinc-800'
                      : 'border border-zinc-300 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
                    : isDark
                      ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                      : 'bg-zinc-900 text-white hover:bg-zinc-800'
                }`}
              >
                <ExternalLink className="h-2.5 w-2.5" />
                <span>Gemini</span>
              </button>
            )}
            {!isGeminiReady &&
              providerAvailability?.localReady &&
              providerAvailability.localModels.length > 0 &&
              onSwitchToLocalProvider && (
                <button
                  type="button"
                  onClick={() =>
                    void onSwitchToLocalProvider(providerAvailability.localModels[0]?.id)
                  }
                  className={primaryBtn}
                  title={`Detected LM Studio (${providerAvailability.localModels[0]?.id})`}
                >
                  Use Local
                </button>
              )}
          </div>
        </div>

        {pageContext?.isAssessmentRestricted && (
          <div
            className={`rounded-lg border px-2.5 py-1.5 text-[11px] flex items-start gap-1.5 ${
              isDark
                ? 'border-zinc-700 bg-zinc-900 text-zinc-200'
                : 'border-zinc-300 bg-zinc-100 text-zinc-800'
            }`}
          >
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>
              Restricted or graded assessment detected. Automatic submission and code insertion are
              disabled.
            </span>
          </div>
        )}

        {needsSitePermission && (
          <div
            className={`flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
              isDark
                ? 'border-zinc-600 bg-zinc-900 text-zinc-100'
                : 'border-zinc-400 bg-white text-zinc-900'
            }`}
          >
            <span>Site access permission is required for this origin.</span>
            <button
              type="button"
              onClick={() => void onGrantSitePermission()}
              className={primaryBtn}
            >
              <ShieldCheck className="h-3 w-3" />
              <span>Grant Access</span>
            </button>
          </div>
        )}
      </div>

      {/* Scrollable Agent Conversation Stream */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3.5 space-y-3.5">
        {/* Welcome / Empty Conversation State */}
        {!agentState && chatMessages.length === 0 && (
          <div className="flex flex-col items-center justify-center text-center py-8 px-2 space-y-4 animate-agy-enter">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-2xl border ${
                isDark
                  ? 'border-zinc-800 bg-zinc-900 text-zinc-100'
                  : 'border-zinc-200 bg-white text-zinc-900'
              }`}
            >
              <Sparkles className="h-4 w-4" />
            </div>
            <div className="space-y-1 max-w-xs">
              <h2
                className={`text-sm font-semibold tracking-tight ${
                  isDark ? 'text-zinc-100' : 'text-zinc-900'
                }`}
              >
                Autonomous Browser Agent
              </h2>
              <p className={`text-[11px] leading-relaxed ${mutedText}`}>
                Give any web task in plain language. The agent inspects the page, plans steps,
                executes actions, and verifies completion.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-sm">
              {[
                'Summarize this active page cleanly',
                'Compare information across open tabs',
                'Extract structured data from this page',
              ].map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => setTaskInput(suggestion)}
                  className={`rounded-full border px-3 py-1 text-[11px] transition-colors ${
                    isDark
                      ? 'border-zinc-800 bg-zinc-900/70 text-zinc-300 hover:border-zinc-600 hover:text-white'
                      : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400 hover:text-zinc-950'
                  }`}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Active Autonomous Agent Turn inside Conversation */}
        {agentState && (
          <div className="space-y-3 animate-agy-enter">
            {/* User Prompt Bubble */}
            <div className="flex justify-end">
              <div
                className={`max-w-[88%] rounded-2xl rounded-tr-sm px-3.5 py-2 text-xs leading-relaxed ${
                  isDark
                    ? 'bg-zinc-800 text-zinc-100 border border-zinc-700/70'
                    : 'bg-zinc-900 text-white'
                }`}
              >
                {agentState.objective}
              </div>
            </div>

            {/* Agent Response Container */}
            <div className={cardCls + ' space-y-2.5'}>
              {/* Current Task Status Strip */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className={`h-2 w-2 rounded-full shrink-0 ${
                      statusChip.pulse ? 'animate-agy-pulse' : ''
                    } ${isDark ? 'bg-white' : 'bg-zinc-900'}`}
                  />
                  <span className="text-xs font-semibold truncate">
                    {isRunning
                      ? liveLabel
                      : agentState.status === 'completed'
                        ? 'Objective verified'
                        : agentState.status === 'paused' || agentState.status === 'paused_ambiguous'
                          ? 'Execution paused'
                          : agentState.status === 'stopped'
                            ? 'Execution stopped'
                            : agentState.status === 'failed'
                              ? 'Task failed'
                              : 'Awaiting your response'}
                  </span>
                </div>
                <span
                  data-testid="agent-status-badge"
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusChip.classes}`}
                >
                  {statusChip.label}
                </span>
              </div>

              {/* 4-Stage Lifecycle Progress Bar */}
              {(() => {
                const phasesSeen = new Set(agentState.activityLog.map((e) => e.phase));
                const hasPlan = Boolean(agentState.plan);
                const allTasksDone =
                  tasks.length > 0 &&
                  tasks.every((t) => t.status === 'completed' || t.status === 'skipped');
                const stages = [
                  {
                    label: 'Understanding',
                    status:
                      hasPlan || phasesSeen.has('planning')
                        ? 'Done'
                        : phasesSeen.has('understanding')
                          ? 'Active'
                          : 'Pending',
                  },
                  {
                    label: 'Planning',
                    status: hasPlan ? 'Done' : phasesSeen.has('planning') ? 'Active' : 'Pending',
                  },
                  {
                    label: 'Execution',
                    status: allTasksDone
                      ? 'Done'
                      : hasPlan && (isRunning || isPausedOrWaiting || agentState.totalActionsExecuted > 0)
                        ? 'Active'
                        : 'Pending',
                  },
                  {
                    label: 'Verification',
                    status:
                      agentState.status === 'completed'
                        ? 'Done'
                        : phasesSeen.has('verifying_result') && allTasksDone
                          ? 'Active'
                          : 'Pending',
                  },
                ];
                return (
                  <div className="space-y-1.5">
                    {tasks.length > 0 && (
                      <div className="flex items-center justify-between text-[10px]">
                        <span className={mutedText}>
                          Progress: {completedCount}/{tasks.length} tasks ({progressPct}%)
                        </span>
                        <span className={`font-mono ${mutedText}`}>
                          Actions {agentState.totalActionsExecuted} · AI {agentState.totalGeminiRequests}
                        </span>
                      </div>
                    )}
                    {tasks.length > 0 && (
                      <div
                        className={`w-full h-1 rounded-full overflow-hidden ${
                          isDark ? 'bg-zinc-800' : 'bg-zinc-200'
                        }`}
                      >
                        <div
                          className={`h-full transition-all duration-300 ${
                            isDark ? 'bg-white' : 'bg-zinc-900'
                          }`}
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    )}
                    <div className="grid grid-cols-4 gap-1 text-[10px]">
                      {stages.map((st) => (
                        <div
                          key={st.label}
                          className={`rounded-md border px-1.5 py-1 text-center ${
                            st.status === 'Done'
                              ? isDark
                                ? 'border-zinc-600 bg-zinc-800 text-white'
                                : 'border-zinc-800 bg-zinc-900 text-white'
                              : st.status === 'Active'
                                ? isDark
                                  ? 'border-white/50 bg-zinc-900 text-zinc-100'
                                  : 'border-zinc-600 bg-zinc-100 text-zinc-950'
                                : isDark
                                  ? 'border-zinc-800/80 bg-zinc-950/60 text-zinc-500'
                                  : 'border-zinc-200 bg-zinc-50 text-zinc-400'
                          }`}
                        >
                          <div className="font-medium truncate">{st.label}</div>
                          <div className="text-[9px] opacity-75">{st.status}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Captured Screenshot Visual Inspection Preview (if enabled & captured) */}
              {agentState.lastScreenshotDataUrl && (
                <details
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
                    isDark ? 'border-zinc-800 bg-zinc-950/60' : 'border-zinc-200 bg-zinc-50'
                  }`}
                >
                  <summary className="cursor-pointer font-medium select-none">
                    Latest Viewport Visual Capture
                  </summary>
                  <img
                    src={agentState.lastScreenshotDataUrl}
                    alt="Captured browser viewport state"
                    className="mt-2 w-full rounded border border-zinc-800 object-contain max-h-40"
                  />
                </details>
              )}

              {/* Context Sharing Preview Gate */}
              {agentState.pendingContextPreview && (
                <div
                  className={`rounded-lg border p-3 space-y-2 text-xs ${
                    isDark
                      ? 'border-zinc-500 bg-zinc-950 text-zinc-100'
                      : 'border-zinc-700 bg-zinc-50 text-zinc-900'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <ShieldAlert className="h-4 w-4" />
                    <span>Gemini Context Sharing Preview</span>
                  </div>
                  <p className={`text-[11px] ${mutedText}`}>
                    Minimal page context below will be sent to Google Gemini via your logged-in
                    session:
                  </p>
                  <pre
                    className={`max-h-36 overflow-auto rounded-md border p-2 font-mono text-[10px] whitespace-pre-wrap ${
                      isDark
                        ? 'border-zinc-800 bg-zinc-900 text-zinc-200'
                        : 'border-zinc-200 bg-white text-zinc-800'
                    }`}
                  >
                    {agentState.pendingContextPreview.promptPreview}
                  </pre>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void onResolveContextPreview(true)}
                      className={`flex-1 py-1.5 ${primaryBtn}`}
                    >
                      Approve & Send
                    </button>
                    <button
                      type="button"
                      onClick={() => void onResolveContextPreview(false)}
                      className={`flex-1 py-1.5 ${subtleBtn}`}
                    >
                      Decline & Stop
                    </button>
                  </div>
                </div>
              )}

              {/* Provider Fallback Confirmation Gate */}
              {agentState.pendingProviderFallback && onResolveProviderFallback && (
                <div
                  data-testid="provider-fallback-card"
                  className={`rounded-lg border p-3 space-y-2 text-xs ${
                    isDark
                      ? 'border-zinc-500 bg-zinc-950 text-zinc-100'
                      : 'border-zinc-700 bg-zinc-50 text-zinc-900'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    <AlertTriangle className="h-4 w-4" />
                    <span>
                      Gemini Unavailable — Fallback AI (
                      {agentState.pendingProviderFallback.suggestedMode.toUpperCase()}) Available
                    </span>
                  </div>
                  <p className={`text-[11px] ${mutedText}`}>
                    {agentState.pendingProviderFallback.reason}
                  </p>
                  <p className={`text-[10px] font-mono break-all ${mutedText}`}>
                    Fallback: {agentState.pendingProviderFallback.model} @{' '}
                    {agentState.pendingProviderFallback.endpoint}
                  </p>
                  {agentState.pendingProviderFallback.requiresDataDisclosure && (
                    <p className="text-[10px]">
                      Privacy Notice: Approving Cloud fallback will send page observations and task
                      context to your configured Cloud AI provider.
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void onResolveProviderFallback(true)}
                      className={`flex-1 py-1.5 ${primaryBtn}`}
                    >
                      Approve Fallback & Continue
                    </button>
                    <button
                      type="button"
                      onClick={() => void onResolveProviderFallback(false)}
                      className={`flex-1 py-1.5 ${subtleBtn}`}
                    >
                      Decline & Pause
                    </button>
                  </div>
                </div>
              )}

              {/* Inline User Approval Gate */}
              {agentState.pendingApproval && (
                <div
                  className={`rounded-lg border p-3 space-y-2 text-xs ${
                    isDark
                      ? 'border-white/40 bg-zinc-950 text-zinc-100'
                      : 'border-zinc-800 bg-zinc-50 text-zinc-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      <AlertTriangle className="h-4 w-4" />
                      <span>User Approval Required: {agentState.pendingApproval.action.type}</span>
                    </span>
                    {agentState.pendingApproval.actionCategory && (
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                          isDark
                            ? 'border-zinc-600 bg-zinc-900 text-zinc-200'
                            : 'border-zinc-400 bg-white text-zinc-800'
                        }`}
                      >
                        {agentState.pendingApproval.actionCategory}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px]">{agentState.pendingApproval.reason}</p>
                  <p className={`text-[10px] font-mono break-all ${mutedText}`}>
                    Target: {agentState.pendingApproval.targetUrl}
                  </p>
                  <p className={`text-[11px] ${mutedText}`}>
                    Rationale: {agentState.pendingApproval.action.rationale}
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void onResolveApproval(true)}
                      className={`flex-1 py-1.5 ${primaryBtn}`}
                    >
                      Approve Action
                    </button>
                    <button
                      type="button"
                      onClick={() => void onResolveApproval(false)}
                      className={`flex-1 py-1.5 ${subtleBtn}`}
                    >
                      Decline & Pause
                    </button>
                  </div>
                </div>
              )}

              {/* Inline User Input / Masked Credential Prompt */}
              {agentState.pendingUserInput && onSubmitUserInput && (
                <div
                  data-testid="pending-user-input-card"
                  className={`rounded-lg border p-3 space-y-2 text-xs ${
                    isDark
                      ? 'border-white/40 bg-zinc-950 text-zinc-100'
                      : 'border-zinc-800 bg-zinc-50 text-zinc-900'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 font-semibold">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldAlert className="h-4 w-4" />
                      <span>
                        {agentState.pendingUserInput.secret
                          ? 'Masked Credential Input Required'
                          : agentState.pendingUserInput.kind === 'companion_setup'
                            ? 'Windows Desktop Companion Required'
                            : 'User Input Needed'}
                      </span>
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                        isDark
                          ? 'border-zinc-700 bg-zinc-900 text-zinc-300'
                          : 'border-zinc-300 bg-white text-zinc-700'
                      }`}
                    >
                      {agentState.pendingUserInput.kind}
                    </span>
                  </div>
                  <p className="text-[11px]">{agentState.pendingUserInput.prompt}</p>
                  <p className={`text-[10px] ${mutedText}`}>{agentState.pendingUserInput.reason}</p>

                  {agentState.pendingUserInput.kind === 'companion_setup' ? (
                    <div className="space-y-2">
                      {companionStatus?.installCommand && (
                        <div className="space-y-1">
                          <code className="block rounded border border-zinc-800 bg-black/50 p-1.5 font-mono text-[10px] break-all">
                            {companionStatus.installCommand}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard
                                ?.writeText(companionStatus.installCommand ?? '')
                                .then(() => {
                                  setCopiedInstallCmd(true);
                                  setTimeout(() => setCopiedInstallCmd(false), 2000);
                                });
                            }}
                            className={subtleBtn}
                          >
                            {copiedInstallCmd ? 'Copied Install Command' : 'Copy Installer Command'}
                          </button>
                        </div>
                      )}
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            void onRefreshCompanion?.(true).then(() => onResumeAgent())
                          }
                          className={`flex-1 py-1.5 ${primaryBtn}`}
                        >
                          Reconnect & Continue
                        </button>
                        <button
                          type="button"
                          onClick={() => void onSubmitUserInput({ cancelled: true })}
                          className={`flex-1 py-1.5 ${subtleBtn}`}
                        >
                          Cancel Task
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <input
                        type={agentState.pendingUserInput.secret ? 'password' : 'text'}
                        aria-label={
                          agentState.pendingUserInput.secret
                            ? 'Sensitive credential input (masked)'
                            : 'User response input'
                        }
                        autoComplete="off"
                        value={userInputValue}
                        onChange={(e) => setUserInputValue(e.target.value)}
                        placeholder={
                          agentState.pendingUserInput.secret
                            ? 'Enter secret securely (never logged or saved)'
                            : 'Type confirmation or clarification (optional if completed manually)'
                        }
                        className={inputCls}
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            const val = userInputValue;
                            setUserInputValue('');
                            void onSubmitUserInput({ value: val, submitWithEnter: true });
                          }}
                          className={`flex-1 py-1.5 ${primaryBtn}`}
                        >
                          {agentState.pendingUserInput.secret
                            ? 'Type Securely & Continue'
                            : 'Submit & Continue'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setUserInputValue('');
                            void onSubmitUserInput({ cancelled: true });
                          }}
                          className={`flex-1 py-1.5 ${subtleBtn}`}
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Blocker / 1-Click Recovery Banner */}
              {agentState.blockerReason && (
                <div
                  data-testid="recovery-blocker-panel"
                  className={`rounded-lg border p-2.5 space-y-1.5 text-[11px] ${
                    isDark
                      ? 'border-zinc-700 bg-zinc-950 text-zinc-200'
                      : 'border-zinc-300 bg-zinc-50 text-zinc-800'
                  }`}
                >
                  <div>
                    <span className="font-semibold">Status Note / Recovery: </span>
                    {agentState.blockerReason}
                  </div>
                  {agentState.recoveryNotes && agentState.recoveryNotes.length > 0 && (
                    <div className={`text-[10px] ${mutedText}`}>
                      Latest recovery log:{' '}
                      {agentState.recoveryNotes[agentState.recoveryNotes.length - 1]}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {agentState.permissionRequiredUrl && (
                      <button
                        type="button"
                        onClick={() => void onGrantSitePermission(agentState.permissionRequiredUrl)}
                        className={primaryBtn}
                      >
                        <ShieldCheck className="h-3 w-3" />
                        <span>
                          Grant Access & Retry (
                          {(() => {
                            try {
                              return new URL(agentState.permissionRequiredUrl).origin;
                            } catch {
                              return agentState.permissionRequiredUrl;
                            }
                          })()}
                          )
                        </span>
                      </button>
                    )}
                    {isPausedOrWaiting && !agentState.pendingApproval && !agentState.pendingProviderFallback && (
                      <button type="button" onClick={() => void onRetryAgent()} className={subtleBtn}>
                        <RotateCcw className="h-3 w-3" />
                        <span>Retry Step</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Structured Completion Report */}
              {(agentState.status === 'completed' ||
                agentState.status === 'failed' ||
                agentState.status === 'stopped') && (
                <div
                  data-testid="completion-report-card"
                  className={`rounded-lg border p-2.5 space-y-1.5 text-[11px] ${
                    agentState.status === 'completed'
                      ? isDark
                        ? 'border-zinc-600 bg-zinc-950 text-zinc-100'
                        : 'border-zinc-800 bg-zinc-50 text-zinc-900'
                      : isDark
                        ? 'border-zinc-700 bg-zinc-950 text-zinc-300'
                        : 'border-zinc-400 bg-zinc-100 text-zinc-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">
                      {agentState.status === 'completed'
                        ? 'Completed Report'
                        : agentState.status === 'stopped'
                          ? 'Execution Stopped Report'
                          : 'Execution Failed Report'}
                    </span>
                    <div className="flex items-center gap-1">
                      {agentState.executionMode && (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                            isDark
                              ? 'border-zinc-700 bg-zinc-900 text-zinc-300'
                              : 'border-zinc-300 bg-white text-zinc-700'
                          }`}
                        >
                          {agentState.executionMode === 'visual_computer_use' ? 'Visual OS' : 'DOM'}
                        </span>
                      )}
                      {agentState.finalStatus && (
                        <span
                          className={`rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase ${
                            isDark
                              ? 'border-zinc-600 bg-zinc-900 text-zinc-200'
                              : 'border-zinc-400 bg-white text-zinc-800'
                          }`}
                        >
                          {agentState.finalStatus}
                        </span>
                      )}
                    </div>
                  </div>
                  {(agentState.finalVerification?.summary ?? agentState.finalSummary) && (
                    <p className="leading-relaxed">
                      <span className="font-semibold">Verified Summary: </span>
                      {agentState.finalVerification?.summary ?? agentState.finalSummary}
                    </p>
                  )}
                  <div className={`text-[10px] ${mutedText}`}>
                    Accomplished: {completedCount}/{tasks.length} task(s) · Not accomplished:{' '}
                    {failedCount + pendingCount} remaining
                  </div>
                  {agentState.finalVerification &&
                    agentState.finalVerification.remainingGaps.length > 0 && (
                      <div className="text-[10px]">
                        Remaining gaps: {agentState.finalVerification.remainingGaps.join('; ')}
                      </div>
                    )}
                  {agentState.finalVerification?.evidence &&
                    agentState.finalVerification.evidence.length > 0 && (
                      <div className={`text-[10px] ${mutedText}`}>
                        Evidence: {agentState.finalVerification.evidence.slice(0, 3).join(' · ')}
                      </div>
                    )}
                  {(() => {
                    const visitedUrls = [
                      ...new Set(
                        [
                          ...(agentState.checkpoints ?? []).map((cp) => cp.urlBefore),
                          ...Object.values(agentState.tabObservations ?? {}).map((t) => t.url),
                          agentState.lastObservation?.url ?? '',
                        ].filter((u) => /^https?:\/\//i.test(u))
                      ),
                    ].slice(0, 4);
                    if (visitedUrls.length === 0) return null;
                    return (
                      <div className={`text-[10px] truncate ${mutedText}`}>
                        Pages inspected: {visitedUrls.join(' · ')}
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Expandable Execution Plan, Task Inspector & Timeline Drawer */}
              <div
                className={`rounded-lg border ${
                  isDark ? 'border-zinc-800 bg-zinc-950/60' : 'border-zinc-200 bg-zinc-50/80'
                }`}
              >
                <div className="flex items-center justify-between px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => setShowPlanDrawer((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium"
                  >
                    {showPlanDrawer ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                    <span>Execution Plan ({completedCount}/{tasks.length})</span>
                  </button>

                  {showPlanDrawer && (
                    <div
                      className={`inline-flex rounded-md border overflow-hidden text-[10px] ${
                        isDark ? 'border-zinc-800' : 'border-zinc-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setActivityView('feed')}
                        className={`px-2 py-0.5 transition-colors ${
                          activityView === 'feed'
                            ? isDark
                              ? 'bg-zinc-100 text-zinc-950 font-semibold'
                              : 'bg-zinc-900 text-white font-semibold'
                            : mutedText
                        }`}
                      >
                        Feed
                      </button>
                      <button
                        type="button"
                        onClick={() => setActivityView('timeline')}
                        className={`px-2 py-0.5 transition-colors ${
                          activityView === 'timeline'
                            ? isDark
                              ? 'bg-zinc-100 text-zinc-950 font-semibold'
                              : 'bg-zinc-900 text-white font-semibold'
                            : mutedText
                        }`}
                      >
                        Timeline ({(agentState.checkpoints ?? []).length})
                      </button>
                    </div>
                  )}
                </div>

                {showPlanDrawer && (
                  <div className="border-t border-zinc-800/40 px-2.5 py-2 space-y-2">
                    {/* Task List with Per-Task Verification Inspector */}
                    {tasks.length === 0 ? (
                      <p className={`text-[11px] ${mutedText}`}>
                        Decomposing objective into tasks...
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {tasks.map((task) => {
                          const isCurrent = task.id === agentState.currentTaskId;
                          const isInspected = inspectedTaskId === task.id;
                          return (
                            <div
                              key={task.id}
                              className={`rounded-md border p-2 text-[11px] transition-colors ${
                                isCurrent
                                  ? isDark
                                    ? 'border-zinc-500 bg-zinc-900'
                                    : 'border-zinc-700 bg-white'
                                  : isDark
                                    ? 'border-zinc-800/80 bg-zinc-950/60'
                                    : 'border-zinc-200 bg-white'
                              }`}
                            >
                              <button
                                type="button"
                                onClick={() => setInspectedTaskId(isInspected ? null : task.id)}
                                className="w-full text-left flex items-start justify-between gap-2"
                              >
                                <div className="flex items-start gap-1.5 min-w-0">
                                  {task.status === 'completed' ? (
                                    <CheckCircle2
                                      className={`h-3.5 w-3.5 shrink-0 mt-0.5 ${
                                        isDark ? 'text-zinc-100' : 'text-zinc-900'
                                      }`}
                                    />
                                  ) : task.status === 'failed' || task.status === 'blocked' ? (
                                    <XCircle className="h-3.5 w-3.5 shrink-0 text-zinc-400 mt-0.5" />
                                  ) : task.status === 'in_progress' ? (
                                    <Loader2
                                      className={`h-3.5 w-3.5 shrink-0 animate-spin mt-0.5 ${
                                        isDark ? 'text-white' : 'text-zinc-900'
                                      }`}
                                    />
                                  ) : (
                                    <Circle className="h-3.5 w-3.5 shrink-0 text-zinc-600 mt-0.5" />
                                  )}
                                  <div className="min-w-0">
                                    <div className="font-medium break-words">
                                      <span className={`font-mono text-[10px] mr-1 ${mutedText}`}>
                                        {task.id}
                                      </span>
                                      {task.description}
                                    </div>
                                    <div className={`text-[10px] ${mutedText}`}>
                                      Criteria: {task.completionCriteria}
                                    </div>
                                    {task.lastError && (
                                      <div className="text-[10px] text-zinc-300 mt-0.5">
                                        {task.lastError}
                                      </div>
                                    )}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9px] ${
                                    isDark
                                      ? 'bg-zinc-800 text-zinc-300'
                                      : 'bg-zinc-100 text-zinc-700'
                                  }`}
                                >
                                  {task.status}
                                </span>
                              </button>

                              {isInspected && (
                                <div
                                  data-testid={`task-inspector-${task.id}`}
                                  className={`mt-2 border-t pt-1.5 space-y-0.5 text-[10px] ${
                                    isDark
                                      ? 'border-zinc-800 text-zinc-300'
                                      : 'border-zinc-200 text-zinc-700'
                                  }`}
                                >
                                  <div>
                                    Method: <span className="font-mono">{task.executionMethod}</span> ·
                                    Priority: <span className="font-mono">{task.priority}</span> ·
                                    Attempts:{' '}
                                    <span className="font-mono">
                                      {task.retryPolicy.attempts}/{task.retryPolicy.maxRetries}
                                    </span>
                                  </div>
                                  <div>
                                    Dependencies:{' '}
                                    <span className="font-mono">
                                      {task.dependencies.length > 0
                                        ? task.dependencies.join(', ')
                                        : 'None'}
                                    </span>
                                  </div>
                                  {task.expectedResult && (
                                    <div>Expected: {task.expectedResult}</div>
                                  )}
                                  {(task.actualResult || task.resultSummary) && (
                                    <div className="font-medium">
                                      Result: {task.actualResult ?? task.resultSummary}
                                    </div>
                                  )}
                                  {task.evidence && task.evidence.length > 0 && (
                                    <div>Evidence: {task.evidence.join(' | ')}</div>
                                  )}
                                  {task.recoveryHistory && task.recoveryHistory.length > 0 && (
                                    <div>Recovery: {task.recoveryHistory.join(' | ')}</div>
                                  )}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Activity Feed or Checkpoint Timeline */}
                    {agentState.activityLog.length > 0 &&
                      (activityView === 'timeline' ? (
                        <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                          {(agentState.checkpoints ?? []).length === 0 ? (
                            <p className={`text-[10px] ${mutedText}`}>
                              No execution checkpoints recorded yet.
                            </p>
                          ) : (
                            (agentState.checkpoints ?? []).map((cp, idx) => (
                              <div
                                key={cp.checkpointId}
                                className={`rounded border px-2 py-1 text-[10px] ${
                                  isDark
                                    ? 'border-zinc-800 bg-zinc-950 text-zinc-300'
                                    : 'border-zinc-200 bg-white text-zinc-800'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold">
                                    #{idx + 1} {cp.actionType ?? cp.phase} ({cp.outcome})
                                  </span>
                                  <span className={`text-[9px] ${mutedText}`}>
                                    {new Date(cp.timestamp).toLocaleTimeString([], {
                                      hour: '2-digit',
                                      minute: '2-digit',
                                      second: '2-digit',
                                    })}
                                  </span>
                                </div>
                                <div className={`text-[9px] truncate ${mutedText}`}>
                                  Task: {cp.taskId ?? 'n/a'} ·{' '}
                                  {cp.consequential ? 'Consequential' : 'Read/Safe'} · {cp.urlBefore}
                                </div>
                              </div>
                            ))
                          )}
                        </div>
                      ) : (
                        <div className="max-h-40 overflow-y-auto space-y-1 pr-1">
                          {[...agentState.activityLog].reverse().map((entry) => (
                            <div
                              key={entry.id}
                              className={`rounded border px-2 py-1 text-[10px] ${
                                isDark
                                  ? 'border-zinc-800/80 bg-zinc-950/50 text-zinc-300'
                                  : 'border-zinc-200 bg-white text-zinc-800'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium truncate">{entry.title}</span>
                                <span
                                  className={`shrink-0 inline-flex items-center gap-0.5 text-[9px] ${mutedText}`}
                                >
                                  <Clock className="h-2.5 w-2.5" />
                                  {new Date(entry.timestamp).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    second: '2-digit',
                                  })}
                                </span>
                              </div>
                              {entry.detail && (
                                <p className={`text-[10px] mt-0.5 break-words ${mutedText}`}>
                                  {entry.detail}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Direct Conversational / Coding Messages */}
        {chatMessages.length > 0 && (
          <div className="space-y-2.5">
            {chatMessages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`rounded-2xl border p-3 ${
                    isUser
                      ? isDark
                        ? 'ml-8 rounded-tr-sm border-zinc-700/70 bg-zinc-800 text-zinc-100'
                        : 'ml-8 rounded-tr-sm border-zinc-900 bg-zinc-900 text-white'
                      : isDark
                        ? 'mr-2 rounded-tl-sm border-zinc-800 bg-zinc-900/70 text-zinc-100'
                        : 'mr-2 rounded-tl-sm border-zinc-200 bg-white text-zinc-900'
                  }`}
                >
                  <div className={`mb-1 flex items-center justify-between text-[10px] ${mutedText}`}>
                    <span className="font-semibold uppercase tracking-wider">
                      {isUser ? 'You' : 'Agent AI'}
                      {msg.actionType && msg.actionType !== 'chat' ? ` · ${msg.actionType}` : ''}
                    </span>
                    <span>
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  {msg.isStreaming && !msg.content ? (
                    <p className={`text-xs animate-pulse ${mutedText}`}>Thinking...</p>
                  ) : (
                    <MarkdownRenderer
                      content={msg.content}
                      onOpenCodeInWorkspace={onOpenCodeInWorkspace}
                      theme={theme}
                    />
                  )}
                </div>
              );
            })}
            <div className="flex items-center gap-2">
              {isGenerating ? (
                <button type="button" onClick={() => void onStopChatGeneration()} className={subtleBtn}>
                  <Square className="h-3 w-3 fill-current" />
                  <span>Stop generation</span>
                </button>
              ) : (
                chatMessages.some((m) => m.role === 'user') && (
                  <button type="button" onClick={() => void onRegenerateChat()} className={subtleBtn}>
                    <RotateCcw className="h-3 w-3" />
                    <span>Regenerate</span>
                  </button>
                )
              )}
            </div>
          </div>
        )}

        {/* Expandable Page & Coding Tools (Auto-surfaced when a coding page/editor is detected) */}
        <div
          className={`rounded-xl border ${
            isDark ? 'border-zinc-800/90 bg-zinc-900/40' : 'border-zinc-200 bg-white'
          }`}
        >
          <button
            type="button"
            onClick={() => setShowCodingTools((v) => !v)}
            className="w-full flex items-center justify-between px-3 py-2 text-[11px] font-medium"
          >
            <span className="inline-flex items-center gap-1.5">
              <TerminalSquare className={`h-3.5 w-3.5 ${mutedText}`} />
              <span>Page & Developer Tools</span>
              {problem && (
                <span className={`font-mono text-[10px] ${mutedText}`}>
                  · Problem Detected
                </span>
              )}
            </span>
            {showCodingSection ? (
              <ChevronDown className="h-3.5 w-3.5" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" />
            )}
          </button>

          {showCodingSection && (
            <div className="border-t border-zinc-800/40 p-3 space-y-2.5">
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div>
                  <span className={mutedText}>Adapter:</span>{' '}
                  <span className="font-medium">{pageContext?.adapterName || 'General Page'}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className={mutedText}>Lang:</span>
                  <select
                    aria-label="Target Programming Language"
                    value={selectedLanguage}
                    onChange={(e) => void onSelectLanguage(e.target.value as SupportedLanguage)}
                    className={`rounded border px-1.5 py-0.5 text-[11px] font-medium outline-none ${
                      isDark
                        ? 'border-zinc-700 bg-zinc-950 text-zinc-100'
                        : 'border-zinc-300 bg-zinc-50 text-zinc-900'
                    }`}
                  >
                    {SUPPORTED_LANGUAGES.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <ProblemCard problem={problem} onSaveProblem={onSaveProblem} theme={theme} />

              {pageContext?.executionOutput && pageContext.executionOutput.status !== 'idle' && (
                <div className={cardCls}>
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={`font-semibold ${mutedText}`}>Detected Execution Output</span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                        isDark ? 'bg-zinc-800 text-zinc-200' : 'bg-zinc-100 text-zinc-800'
                      }`}
                    >
                      {pageContext.executionOutput.status}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-3 font-mono text-[11px]">
                    {pageContext.executionOutput.rawText}
                  </p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={isReadingPage}
                  onClick={() => void onReadProblem()}
                  className={subtleBtn + ' py-1.5'}
                >
                  <RefreshCw className={`h-3 w-3 ${isReadingPage ? 'animate-spin' : ''}`} />
                  <span>{isReadingPage ? 'Reading...' : 'Read Problem'}</span>
                </button>

                <button
                  type="button"
                  disabled={isGenerating || !problem}
                  onClick={() => void onGenerateSolution()}
                  className={primaryBtn + ' py-1.5'}
                >
                  <Sparkles className="h-3 w-3" />
                  <span>{isGenerating ? 'Generating...' : 'Generate Solution'}</span>
                </button>

                <button
                  type="button"
                  disabled={isGenerating || !workspaceCode.trim()}
                  onClick={() => void onExplainSolution()}
                  className={subtleBtn + ' py-1.5'}
                >
                  <BookOpen className="h-3 w-3" />
                  <span>Explain Solution</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowDebugPanel((v) => !v)}
                  className={subtleBtn + ' py-1.5'}
                >
                  <Bug className="h-3 w-3" />
                  <span>Debug Code</span>
                </button>
              </div>

              {showDebugPanel && (
                <DebugPanel
                  workspaceCode={workspaceCode}
                  executionOutput={pageContext?.executionOutput ?? null}
                  isGenerating={isGenerating}
                  onPullEditorCode={onPullEditorCode}
                  onRefreshExecutionOutput={onRefreshExecutionOutput}
                  onRunDebug={async (params) => {
                    await onRunDebug(params);
                    setShowDebugPanel(false);
                  }}
                  onClose={() => setShowDebugPanel(false)}
                  theme={theme}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Sticky Bottom Antigravity Task & Conversation Composer */}
      <div
        className={`shrink-0 border-t px-3.5 py-2.5 ${
          isDark ? 'border-zinc-800/90 bg-zinc-950' : 'border-zinc-200 bg-white'
        }`}
      >
        <div
          className={`rounded-2xl border p-2.5 space-y-2 transition-colors ${
            isDark
              ? 'border-zinc-800 bg-zinc-900 focus-within:border-zinc-500'
              : 'border-zinc-300 bg-zinc-50 focus-within:border-zinc-600'
          }`}
        >
          <textarea
            aria-label="Autonomous task objective"
            rows={2}
            value={taskInput}
            onChange={(e) => setTaskInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder={
              composerMode === 'agent'
                ? 'Tell the autonomous agent what to do in the browser...'
                : 'Ask a direct question about this page, workflow, or code...'
            }
            className={`w-full resize-none bg-transparent text-xs outline-none ${
              isDark
                ? 'text-zinc-100 placeholder:text-zinc-500'
                : 'text-zinc-900 placeholder:text-zinc-400'
            }`}
          />

          {showComposerOptions && (
            <div className="space-y-2 border-t border-zinc-800/40 pt-2">
              <input
                type="url"
                aria-label="Optional start URL"
                value={startUrlInput}
                onChange={(e) => setStartUrlInput(e.target.value)}
                placeholder="Optional start URL (e.g. https://example.com)"
                className={inputCls}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[10px]">
                <button
                  type="button"
                  onClick={onOpenAgentMd}
                  className={`inline-flex items-center gap-1 hover:underline ${mutedText}`}
                >
                  <FileText className="h-3 w-3" />
                  <span>Edit agent.md</span>
                </button>
                {agentState && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void onRetryAgent()}
                      className={`inline-flex items-center gap-1 hover:underline ${mutedText}`}
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Retry Current Step</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void onClearAgentSession()}
                      className={`inline-flex items-center gap-1 hover:underline ${mutedText}`}
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Clear Session</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-1">
              <div
                className={`inline-flex rounded-lg border p-0.5 text-[10px] ${
                  isDark ? 'border-zinc-800 bg-zinc-950' : 'border-zinc-200 bg-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setComposerMode('agent')}
                  title="Autonomous Browser Agent Mode"
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                    composerMode === 'agent'
                      ? isDark
                        ? 'bg-zinc-800 text-white'
                        : 'bg-zinc-900 text-white'
                      : mutedText
                  }`}
                >
                  Auto
                </button>
                <button
                  type="button"
                  onClick={() => setComposerMode('chat')}
                  className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                    composerMode === 'chat'
                      ? isDark
                        ? 'bg-zinc-800 text-white'
                        : 'bg-zinc-900 text-white'
                      : mutedText
                  }`}
                >
                  Ask
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowComposerOptions((v) => !v)}
                aria-label="Toggle composer options"
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] transition-colors ${
                  showComposerOptions
                    ? isDark
                      ? 'bg-zinc-800 text-white'
                      : 'bg-zinc-200 text-zinc-900'
                    : mutedText
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>Options</span>
              </button>
            </div>

            <div className="flex items-center gap-1">
              {isRunning ? (
                <button
                  type="button"
                  onClick={() => void onPauseAgent()}
                  className={subtleBtn}
                >
                  <Pause className="h-3 w-3" />
                  <span>Pause</span>
                </button>
              ) : isPausedOrWaiting ? (
                <button
                  type="button"
                  onClick={() => void onResumeAgent()}
                  className={subtleBtn}
                >
                  <Play className="h-3 w-3" />
                  <span>Resume</span>
                </button>
              ) : null}

              {agentState && agentState.status !== 'idle' && agentState.status !== 'stopped' && (
                <button
                  type="button"
                  onClick={() => void onStopAgent()}
                  className={subtleBtn}
                >
                  <OctagonX className="h-3 w-3" />
                  <span>Stop</span>
                </button>
              )}

              <button
                type="button"
                disabled={
                  !taskInput.trim() ||
                  (composerMode === 'agent' ? isRunning : isGenerating)
                }
                onClick={() => void handleSubmit()}
                className={primaryBtn}
              >
                <ArrowUp className="h-3.5 w-3.5" />
                <span>{composerMode === 'agent' ? 'Start' : 'Send'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
