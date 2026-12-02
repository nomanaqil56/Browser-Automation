import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  Bug,
  CheckCircle2,
  Circle,
  Clock,
  Code2,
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
  Sparkles,
  TerminalSquare,
  Trash2,
  XCircle,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '@/shared/constants';
import type {
  AutonomousSessionState,
  BrowserTabInfo,
  ConnectionStatusInfo,
  ExecutionOutputResult,
  ExtractedProblem,
  GeminiTabStatus,
  PageContextSnapshot,
  SupportedLanguage,
} from '@/shared/types';
import { DebugPanel } from '../components/DebugPanel';
import { ProblemCard } from '../components/ProblemCard';

interface DashboardPageProps {
  pageContext: PageContextSnapshot | null;
  problem: ExtractedProblem | null;
  selectedLanguage: SupportedLanguage;
  workspaceCode: string;
  connectionStatus: ConnectionStatusInfo;
  geminiStatus: GeminiTabStatus | null;
  browserTabs: BrowserTabInfo[];
  selectedTargetTabId: number | null;
  agentState: AutonomousSessionState | null;
  isReadingPage: boolean;
  isGenerating: boolean;
  onSelectTargetTab: (tabId: number | null) => void;
  onRefreshTabs: () => Promise<unknown>;
  onCheckGemini: () => Promise<unknown>;
  onOpenGeminiTab: () => Promise<void>;
  onOpenAgentMd: () => void;
  onStartAgentTask: (params: { objective: string; startUrl?: string }) => Promise<unknown>;
  onPauseAgent: () => Promise<void>;
  onResumeAgent: () => Promise<void>;
  onStopAgent: () => Promise<void>;
  onRetryAgent: () => Promise<void>;
  onClearAgentSession: () => Promise<void>;
  onResolveApproval: (approved: boolean) => Promise<void>;
  onResolveContextPreview: (approved: boolean) => Promise<void>;
  onResolveProviderFallback?: (approved: boolean) => Promise<void>;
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

function getAgentStatusChip(status: AutonomousSessionState['status'] | undefined): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'running':
      return { label: 'Running', classes: 'border-sky-500/40 bg-sky-500/15 text-sky-300' };
    case 'planning':
      return { label: 'Planning', classes: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300' };
    case 'recovering':
      return { label: 'Recovering', classes: 'border-amber-500/40 bg-amber-500/15 text-amber-300' };
    case 'waiting_approval':
    case 'waiting_context_preview':
    case 'waiting_provider_fallback':
    case 'paused_ambiguous':
      return { label: 'Needs Input', classes: 'border-amber-500/50 bg-amber-500/15 text-amber-300' };
    case 'paused':
      return { label: 'Paused', classes: 'border-slate-600 bg-slate-800 text-slate-300' };
    case 'completed':
      return { label: 'Completed', classes: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' };
    case 'stopped':
      return { label: 'Stopped', classes: 'border-rose-500/40 bg-rose-500/15 text-rose-300' };
    case 'failed':
      return { label: 'Failed', classes: 'border-rose-500/40 bg-rose-500/15 text-rose-300' };
    default:
      return { label: 'Idle', classes: 'border-slate-700 bg-slate-800/70 text-slate-400' };
  }
}

export function DashboardPage({
  pageContext,
  problem,
  selectedLanguage,
  workspaceCode,
  connectionStatus,
  geminiStatus,
  browserTabs,
  selectedTargetTabId,
  agentState,
  isReadingPage,
  isGenerating,
  onSelectTargetTab,
  onRefreshTabs,
  onCheckGemini,
  onOpenGeminiTab,
  onOpenAgentMd,
  onStartAgentTask,
  onPauseAgent,
  onResumeAgent,
  onStopAgent,
  onRetryAgent,
  onClearAgentSession,
  onResolveApproval,
  onResolveContextPreview,
  onResolveProviderFallback,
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
  const [startUrlInput, setStartUrlInput] = useState('');
  const [showDebugPanel, setShowDebugPanel] = useState(false);
  const [inspectedTaskId, setInspectedTaskId] = useState<string | null>(null);
  const [activityView, setActivityView] = useState<'feed' | 'timeline'>('feed');
  const isDark = theme === 'dark';

  const cardCls = `rounded-lg border p-3 ${
    isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'
  }`;

  const inputCls = `w-full rounded-md border px-2.5 py-1.5 text-xs outline-none ${
    isDark
      ? 'border-slate-700 bg-slate-950 text-slate-100 focus:border-sky-500'
      : 'border-slate-300 bg-white text-slate-900 focus:border-sky-500'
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
    agentState?.status === 'waiting_context_preview' ||
    agentState?.status === 'waiting_provider_fallback';

  const statusChip = getAgentStatusChip(agentState?.status);
  const nonGeminiTabs = browserTabs.filter((t) => !t.isGemini);

  const handleStartAgent = async () => {
    const trimmed = taskInput.trim();
    if (!trimmed) return;
    await onStartAgentTask({
      objective: trimmed,
      startUrl: startUrlInput.trim() || undefined,
    });
  };

  return (
    <div className="space-y-3 p-3">
      {/* 1. AUTONOMOUS AGENT & GEMINI DASHBOARD */}
      <div className={cardCls + ' space-y-2.5'}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Bot className="h-4 w-4 text-sky-400" />
            <span className="text-xs font-semibold">Agent Dashboard</span>
          </div>
          <span
            data-testid="agent-status-badge"
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusChip.classes}`}
          >
            {statusChip.label}
          </span>
        </div>

        {/* Gemini Web Session Status */}
        <div
          className={`rounded-md border p-2 text-[11px] flex items-center justify-between gap-2 ${
            connectionStatus.mode === 'gemini_web'
              ? geminiStatus?.authenticated && geminiStatus?.interfaceReady
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-200'
              : 'border-slate-800 bg-slate-950/60 text-slate-300'
          }`}
        >
          <div className="min-w-0">
            <div className="font-semibold truncate">
              {connectionStatus.mode === 'gemini_web'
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
                : `Reasoning Engine: ${connectionStatus.mode.toUpperCase()} (${connectionStatus.state})`}
            </div>
            {geminiStatus?.errorMessage && connectionStatus.mode === 'gemini_web' && (
              <p className="text-[10px] opacity-90 truncate">{geminiStatus.errorMessage}</p>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void onCheckGemini().then(() => onTestConnection())}
              title="Verify AI / Gemini Connection"
              className="rounded border border-slate-600/60 bg-slate-900/70 px-2 py-0.5 text-[10px] hover:bg-slate-800"
            >
              Verify
            </button>
            {connectionStatus.mode === 'gemini_web' && (
              <button
                type="button"
                onClick={() => void onOpenGeminiTab()}
                title="Open or focus Gemini tab"
                className="inline-flex items-center gap-0.5 rounded border border-sky-500/40 bg-sky-500/20 px-2 py-0.5 text-[10px] text-sky-200 hover:bg-sky-500/30"
              >
                <ExternalLink className="h-2.5 w-2.5" />
                <span>Gemini</span>
              </button>
            )}
          </div>
        </div>

        {/* Target Browser Tab & Environment */}
        <div className="space-y-1.5 text-[11px]">
          <div className="flex items-center justify-between text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Globe className="h-3 w-3" />
              Active Target Tab
            </span>
            <button
              type="button"
              onClick={() => void onRefreshTabs()}
              className="text-[10px] text-sky-400 hover:underline"
            >
              Refresh Tabs
            </button>
          </div>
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
            className={inputCls}
          >
            {nonGeminiTabs.length === 0 ? (
              <option value="">{pageContext?.title || 'Active webpage tab'}</option>
            ) : (
              nonGeminiTabs.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title.slice(0, 42)} ({new URL(t.url).hostname})
                </option>
              ))
            )}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-2 text-[11px]">
          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-1 text-slate-400">
              <Globe className="h-3 w-3 shrink-0" />
              <span>Website</span>
            </div>
            <p className="font-medium truncate">
              {pageContext?.adapterName || 'No active page'}
            </p>
          </div>

          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-1 text-slate-400">
              <TerminalSquare className="h-3 w-3 shrink-0" />
              <span>Page Editor</span>
            </div>
            <p className="font-medium truncate">
              {pageContext?.editor?.detected
                ? `${pageContext.editor.kind}${pageContext.editor.isReadOnly ? ' (read-only)' : ''}`
                : 'Not detected'}
            </p>
          </div>

          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-1 text-slate-400">
              <Activity className="h-3 w-3 shrink-0" />
              <span>Progress</span>
            </div>
            <p className="font-medium truncate">
              {tasks.length > 0 ? `${completedCount}/${tasks.length} tasks (${progressPct}%)` : 'No active plan'}
            </p>
          </div>

          <div className="space-y-0.5 min-w-0">
            <div className="flex items-center gap-1 text-slate-400">
              <Code2 className="h-3 w-3 shrink-0" />
              <span>Language</span>
            </div>
            <select
              aria-label="Target Programming Language"
              value={selectedLanguage}
              onChange={(e) => void onSelectLanguage(e.target.value as SupportedLanguage)}
              className={`w-full rounded border px-1.5 py-0.5 text-[11px] font-medium outline-none ${
                isDark
                  ? 'border-slate-700 bg-slate-950 text-slate-100'
                  : 'border-slate-300 bg-slate-50 text-slate-900'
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

        {tasks.length > 0 && (
          <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-sky-500 transition-all duration-300"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}

        {pageContext?.isAssessmentRestricted && (
          <div className="rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[11px] text-amber-200 flex items-start gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-400" />
            <span>
              Restricted or graded assessment detected. Automatic submission and restricted code
              insertion are disabled.
            </span>
          </div>
        )}

        {needsSitePermission && (
          <div className="flex items-center justify-between gap-2 rounded bg-amber-500/10 border border-amber-500/25 px-2 py-1.5 text-[11px] text-amber-300">
            <span>Site permission is needed for this domain.</span>
            <button
              type="button"
              onClick={() => void onGrantSitePermission()}
              className="inline-flex shrink-0 items-center gap-1 rounded bg-amber-600 px-2 py-0.5 font-medium text-white hover:bg-amber-500"
            >
              <ShieldCheck className="h-3 w-3" />
              Grant Access
            </button>
          </div>
        )}
      </div>

      {/* 2. NATURAL-LANGUAGE TASK INPUT & AGENT CONTROLS */}
      <div className={cardCls + ' space-y-2.5'}>
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold">Autonomous Task Input</h2>
          <button
            type="button"
            onClick={onOpenAgentMd}
            className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline"
          >
            <FileText className="h-3 w-3" />
            <span>Edit agent.md</span>
          </button>
        </div>

        <textarea
          aria-label="Autonomous task objective"
          rows={2}
          value={taskInput}
          onChange={(e) => setTaskInput(e.target.value)}
          placeholder="Describe a multi-step browser task (e.g., Inspect this GUVI problem, navigate to docs, or fill and verify the form)..."
          className={inputCls + ' resize-none'}
        />

        <input
          type="url"
          aria-label="Optional start URL"
          value={startUrlInput}
          onChange={(e) => setStartUrlInput(e.target.value)}
          placeholder="Optional target URL (leave blank to use active tab)"
          className={inputCls}
        />

        {/* Execution Controls */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={!taskInput.trim() || isRunning}
            onClick={() => void handleStartAgent()}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-sky-600 px-2 py-1.5 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Play className="h-3 w-3" />
            <span>Start</span>
          </button>

          {isRunning ? (
            <button
              type="button"
              onClick={() => void onPauseAgent()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2 py-1.5 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25"
            >
              <Pause className="h-3 w-3" />
              <span>Pause</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!isPausedOrWaiting}
              onClick={() => void onResumeAgent()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2 py-1.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
            >
              <Play className="h-3 w-3" />
              <span>Resume</span>
            </button>
          )}

          <button
            type="button"
            disabled={!agentState || agentState.status === 'idle' || agentState.status === 'stopped'}
            onClick={() => void onStopAgent()}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-500/50 bg-rose-600/20 px-2 py-1.5 text-[11px] font-semibold text-rose-300 hover:bg-rose-600/35 disabled:opacity-40"
          >
            <OctagonX className="h-3 w-3" />
            <span>Stop</span>
          </button>
        </div>

        {agentState && (
          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => void onRetryAgent()}
              className="inline-flex items-center gap-1 text-sky-400 hover:underline"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Retry Current Step</span>
            </button>
            <button
              type="button"
              onClick={() => void onClearAgentSession()}
              className="inline-flex items-center gap-1 text-slate-400 hover:text-rose-400"
            >
              <Trash2 className="h-3 w-3" />
              <span>Clear Session</span>
            </button>
          </div>
        )}
      </div>

      {/* 3. USER APPROVAL / CONTEXT PREVIEW GATES */}
      {agentState?.pendingContextPreview && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 space-y-2 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-amber-300">
            <ShieldAlert className="h-4 w-4" />
            <span>Gemini Context Sharing Preview</span>
          </div>
          <p className="text-[11px] text-amber-100">
            Content below will be sent to Google Gemini via your logged-in browser session:
          </p>
          <pre className="max-h-36 overflow-auto rounded bg-slate-950 p-2 font-mono text-[10px] text-slate-200 whitespace-pre-wrap">
            {agentState.pendingContextPreview.promptPreview}
          </pre>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void onResolveContextPreview(true)}
              className="flex-1 rounded bg-emerald-600 py-1.5 text-[11px] font-medium text-white hover:bg-emerald-500"
            >
              Approve & Send
            </button>
            <button
              type="button"
              onClick={() => void onResolveContextPreview(false)}
              className="flex-1 rounded border border-rose-500/40 py-1.5 text-[11px] text-rose-300 hover:bg-rose-500/20"
            >
              Decline & Stop
            </button>
          </div>
        </div>
      )}

      {agentState?.pendingProviderFallback && onResolveProviderFallback && (
        <div
          data-testid="provider-fallback-card"
          className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 space-y-2 text-xs"
        >
          <div className="flex items-center gap-1.5 font-semibold text-amber-300">
            <AlertTriangle className="h-4 w-4" />
            <span>
              Gemini Unavailable — Fallback AI ({agentState.pendingProviderFallback.suggestedMode.toUpperCase()}) Available
            </span>
          </div>
          <p className="text-[11px] text-amber-100">{agentState.pendingProviderFallback.reason}</p>
          <p className="text-[10px] font-mono text-slate-300 break-all">
            Fallback: {agentState.pendingProviderFallback.model} @ {agentState.pendingProviderFallback.endpoint}
          </p>
          {agentState.pendingProviderFallback.requiresDataDisclosure && (
            <p className="text-[10px] text-amber-200">
              Privacy Notice: Approving Cloud fallback will send page observations and task context to your configured Cloud AI provider.
            </p>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void onResolveProviderFallback(true)}
              className="flex-1 rounded bg-sky-600 py-1.5 text-[11px] font-medium text-white hover:bg-sky-500"
            >
              Approve Fallback & Continue
            </button>
            <button
              type="button"
              onClick={() => void onResolveProviderFallback(false)}
              className="flex-1 rounded border border-slate-700 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              Decline & Pause
            </button>
          </div>
        </div>
      )}

      {agentState?.pendingApproval && (
        <div className="rounded-lg border border-sky-500/50 bg-sky-500/10 p-3 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2 font-semibold text-sky-300">
            <span className="inline-flex items-center gap-1.5">
              <AlertTriangle className="h-4 w-4" />
              <span>User Approval Required: {agentState.pendingApproval.action.type}</span>
            </span>
            {agentState.pendingApproval.actionCategory && (
              <span className="rounded border border-sky-400/40 bg-sky-500/20 px-1.5 py-0.5 font-mono text-[9px] uppercase">
                {agentState.pendingApproval.actionCategory}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-200">{agentState.pendingApproval.reason}</p>
          <p className="text-[10px] font-mono text-slate-400 break-all">
            Target: {agentState.pendingApproval.targetUrl}
          </p>
          <p className="text-[11px] text-slate-300">
            Rationale: {agentState.pendingApproval.action.rationale}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void onResolveApproval(true)}
              className="flex-1 rounded bg-sky-600 py-1.5 text-[11px] font-medium text-white hover:bg-sky-500"
            >
              Approve Action
            </button>
            <button
              type="button"
              onClick={() => void onResolveApproval(false)}
              className="flex-1 rounded border border-slate-700 py-1.5 text-[11px] text-slate-300 hover:bg-slate-800"
            >
              Decline & Pause
            </button>
          </div>
        </div>
      )}

      {/* Blocker / Recovery & Structured Completion Report */}
      {agentState?.blockerReason && (
        <div
          data-testid="recovery-blocker-panel"
          className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 space-y-1.5 text-[11px] text-amber-200"
        >
          <div>
            <span className="font-semibold">Status Note / Recovery: </span>
            {agentState.blockerReason}
          </div>
          {agentState.recoveryNotes && agentState.recoveryNotes.length > 0 && (
            <div className="text-[10px] text-amber-100/80">
              Latest recovery log: {agentState.recoveryNotes[agentState.recoveryNotes.length - 1]}
            </div>
          )}
          {agentState.permissionRequiredUrl && (
            <button
              type="button"
              onClick={() => void onGrantSitePermission(agentState.permissionRequiredUrl)}
              className="inline-flex items-center gap-1 rounded bg-amber-600 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-amber-500"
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
        </div>
      )}

      {agentState &&
        (agentState.status === 'completed' ||
          agentState.status === 'failed' ||
          agentState.status === 'stopped') && (
          <div
            data-testid="completion-report-card"
            className={`rounded-lg border p-2.5 space-y-1.5 text-[11px] ${
              agentState.status === 'completed'
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/40 bg-rose-500/10 text-rose-200'
            }`}
          >
            <div className="font-semibold">
              {agentState.status === 'completed'
                ? 'Completed Report'
                : agentState.status === 'stopped'
                  ? 'Execution Stopped Report'
                  : 'Execution Failed Report'}
            </div>
            {(agentState.finalVerification?.summary ?? agentState.finalSummary) && (
              <p>
                <span className="font-semibold">Verified Summary: </span>
                {agentState.finalVerification?.summary ?? agentState.finalSummary}
              </p>
            )}
            <div className="text-[10px] opacity-90">
              Accomplished: {completedCount}/{tasks.length} task(s) · Not accomplished:{' '}
              {failedCount + pendingCount} remaining
            </div>
            {agentState.finalVerification &&
              agentState.finalVerification.remainingGaps.length > 0 && (
                <div className="text-[10px] text-amber-200">
                  Remaining gaps: {agentState.finalVerification.remainingGaps.join('; ')}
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
                <div className="text-[10px] opacity-85 truncate">
                  Pages inspected: {visitedUrls.join(' · ')}
                </div>
              );
            })()}
          </div>
        )}

      {/* 4. EXECUTION PANEL */}
      {agentState && (
        <div className={cardCls + ' space-y-2'}>
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold">Execution Plan</span>
            <span className="text-[10px] text-slate-400 font-mono">
              Done {completedCount} · Pending {pendingCount} · Failed {failedCount}
            </span>
          </div>

          <p className="text-[11px] text-slate-300">
            <span className="text-slate-400">Objective:</span> {agentState.objective}
          </p>

          {/* Real 4-Stage Execution Progress derived strictly from plan & activity state */}
          {(() => {
            const phasesSeen = new Set(agentState.activityLog.map((e) => e.phase));
            const hasPlan = Boolean(agentState.plan);
            const allTasksDone =
              tasks.length > 0 &&
              tasks.every((t) => t.status === 'completed' || t.status === 'skipped');
            const stages = [
              {
                label: 'Understanding',
                status: hasPlan || phasesSeen.has('planning') ? 'Done' : phasesSeen.has('understanding') ? 'Active' : 'Pending',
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
              <div className="grid grid-cols-4 gap-1 text-[10px]">
                {stages.map((st) => (
                  <div
                    key={st.label}
                    className={`rounded border px-1.5 py-1 text-center ${
                      st.status === 'Done'
                        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                        : st.status === 'Active'
                          ? 'border-sky-500/40 bg-sky-500/10 text-sky-300'
                          : 'border-slate-800 bg-slate-950/50 text-slate-500'
                    }`}
                  >
                    <div className="font-medium truncate">{st.label}</div>
                    <div className="text-[9px] opacity-80">{st.status}</div>
                  </div>
                ))}
              </div>
            );
          })()}

          {agentState.currentAction && (
            <div className="rounded border border-sky-500/30 bg-sky-500/10 px-2 py-1.5 text-[11px] text-sky-200">
              <span className="font-semibold">Current Action:</span> {agentState.currentAction.type} —{' '}
              {agentState.currentAction.rationale}
            </div>
          )}

          {tasks.length === 0 ? (
            <p className="text-[11px] text-slate-400">Decomposing objective into tasks...</p>
          ) : (
            <div className="space-y-1.5">
              {tasks.map((task) => {
                const isCurrent = task.id === agentState.currentTaskId;
                const isInspected = inspectedTaskId === task.id;
                return (
                  <div
                    key={task.id}
                    className={`rounded border p-2 text-[11px] ${
                      isCurrent
                        ? 'border-sky-500/50 bg-sky-500/10'
                        : isDark
                          ? 'border-slate-800 bg-slate-950/60'
                          : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setInspectedTaskId(isInspected ? null : task.id)}
                      className="w-full text-left flex items-start justify-between gap-2"
                    >
                      <div className="flex items-start gap-1.5 min-w-0">
                        {task.status === 'completed' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400 mt-0.5" />
                        ) : task.status === 'failed' || task.status === 'blocked' ? (
                          <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400 mt-0.5" />
                        ) : task.status === 'in_progress' ? (
                          <Loader2 className="h-3.5 w-3.5 shrink-0 text-sky-400 animate-spin mt-0.5" />
                        ) : (
                          <Circle className="h-3.5 w-3.5 shrink-0 text-slate-500 mt-0.5" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium break-words">
                            <span className="font-mono text-[10px] text-slate-400 mr-1">
                              {task.id}
                            </span>
                            {task.description}
                          </div>
                          <div className="text-[10px] text-slate-400">
                            Criteria: {task.completionCriteria}
                          </div>
                          {task.lastError && (
                            <div className="text-[10px] text-rose-300 mt-0.5">{task.lastError}</div>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                        {task.status}
                      </span>
                    </button>
                    {isInspected && (
                      <div
                        data-testid={`task-inspector-${task.id}`}
                        className="mt-2 border-t border-slate-800/80 pt-1.5 space-y-0.5 text-[10px] text-slate-300"
                      >
                        <div>
                          Method: <span className="font-mono">{task.executionMethod}</span> · Priority:{' '}
                          <span className="font-mono">{task.priority}</span> · Attempts:{' '}
                          <span className="font-mono">
                            {task.retryPolicy.attempts}/{task.retryPolicy.maxRetries}
                          </span>
                        </div>
                        <div>
                          Dependencies:{' '}
                          <span className="font-mono">
                            {task.dependencies.length > 0 ? task.dependencies.join(', ') : 'None'}
                          </span>
                        </div>
                        {task.resultSummary && (
                          <div className="text-emerald-300">Result: {task.resultSummary}</div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* 5. LIVE AGENT ACTIVITY & EXECUTION TIMELINE */}
      {agentState && agentState.activityLog.length > 0 && (
        <div className={cardCls + ' space-y-2'}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold">Agent Activity</span>
            <div className="inline-flex rounded border border-slate-700 overflow-hidden text-[10px]">
              <button
                type="button"
                onClick={() => setActivityView('feed')}
                className={`px-2 py-0.5 ${activityView === 'feed' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
              >
                Feed
              </button>
              <button
                type="button"
                onClick={() => setActivityView('timeline')}
                className={`px-2 py-0.5 ${activityView === 'timeline' ? 'bg-sky-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
              >
                Timeline ({(agentState.checkpoints ?? []).length})
              </button>
            </div>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>
              Actions: {agentState.totalActionsExecuted} · AI calls: {agentState.totalGeminiRequests} · Checkpoints: {(agentState.checkpoints ?? []).length}
            </span>
            {agentState.activeReasoningMode && (
              <span className="font-mono uppercase">{agentState.activeReasoningMode}</span>
            )}
          </div>
          {agentState.lastSuccessfulResponseAt && (
            <div className="text-[10px] text-slate-400">
              Last AI response:{' '}
              {new Date(agentState.lastSuccessfulResponseAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              })}
            </div>
          )}
          {activityView === 'timeline' ? (
            <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
              {(agentState.checkpoints ?? []).length === 0 ? (
                <p className="text-[10px] text-slate-400">No execution checkpoints recorded yet.</p>
              ) : (
                (agentState.checkpoints ?? []).map((cp, idx) => (
                  <div
                    key={cp.checkpointId}
                    className={`rounded border px-2 py-1.5 text-[10px] ${
                      isDark ? 'border-slate-800 bg-slate-950/60 text-slate-300' : 'border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold">
                        #{idx + 1} {cp.actionType ?? cp.phase} ({cp.outcome})
                      </span>
                      <span className="text-[9px] text-slate-400">
                        {new Date(cp.timestamp).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                        })}
                      </span>
                    </div>
                    <div className="text-[9px] text-slate-400 truncate">
                      Task: {cp.taskId ?? 'n/a'} · {cp.consequential ? 'Consequential' : 'Read/Safe'} · {cp.urlBefore}
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
              {[...agentState.activityLog].reverse().map((entry) => (
                <div
                  key={entry.id}
                  className={`rounded border px-2 py-1.5 text-[11px] ${
                    entry.level === 'error'
                      ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                      : entry.level === 'warn'
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                        : entry.level === 'success'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                          : isDark
                            ? 'border-slate-800 bg-slate-950/50 text-slate-300'
                            : 'border-slate-200 bg-slate-50 text-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium truncate">{entry.title}</span>
                    <span className="shrink-0 inline-flex items-center gap-0.5 text-[9px] text-slate-400">
                      <Clock className="h-2.5 w-2.5" />
                      {new Date(entry.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </span>
                  </div>
                  {entry.detail && (
                    <p className="text-[10px] opacity-85 mt-0.5 break-words">{entry.detail}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 6. CODING & GUVI WORKFLOW PANEL (PRESERVED) */}
      <ProblemCard problem={problem} onSaveProblem={onSaveProblem} theme={theme} />

      {pageContext?.executionOutput && pageContext.executionOutput.status !== 'idle' && (
        <div className={cardCls}>
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-slate-400">Detected Execution Output</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              {pageContext.executionOutput.status}
            </span>
          </div>
          <p className="mt-1 line-clamp-3 font-mono text-[11px] text-slate-300">
            {pageContext.executionOutput.rawText}
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          disabled={isReadingPage}
          onClick={() => void onReadProblem()}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors disabled:opacity-50 ${
            isDark
              ? 'border-slate-700 bg-slate-900 text-slate-100 hover:bg-slate-800'
              : 'border-slate-300 bg-white text-slate-900 hover:bg-slate-100'
          }`}
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isReadingPage ? 'animate-spin' : ''}`} />
          <span>{isReadingPage ? 'Reading...' : 'Read Problem'}</span>
        </button>

        <button
          type="button"
          disabled={isGenerating || !problem}
          onClick={() => void onGenerateSolution()}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-sky-500 disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>{isGenerating ? 'Generating...' : 'Generate Solution'}</span>
        </button>

        <button
          type="button"
          disabled={isGenerating || !workspaceCode.trim()}
          onClick={() => void onExplainSolution()}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors disabled:opacity-50 ${
            isDark
              ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
          }`}
        >
          <BookOpen className="h-3.5 w-3.5" />
          <span>Explain Solution</span>
        </button>

        <button
          type="button"
          onClick={() => setShowDebugPanel((v) => !v)}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors ${
            showDebugPanel
              ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
              : isDark
                ? 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
          }`}
        >
          <Bug className="h-3.5 w-3.5" />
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
  );
}
