import { useState } from 'react';
import {
  BookOpen,
  Bug,
  Code2,
  Cpu,
  Globe,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TerminalSquare,
} from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '@/shared/constants';
import type {
  ConnectionStatusInfo,
  ExecutionOutputResult,
  ExtractedProblem,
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
  isReadingPage: boolean;
  isGenerating: boolean;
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
  onGrantSitePermission: () => Promise<void>;
  onTestConnection: () => Promise<void>;
  theme: 'dark' | 'light';
}

export function DashboardPage({
  pageContext,
  problem,
  selectedLanguage,
  workspaceCode,
  connectionStatus,
  isReadingPage,
  isGenerating,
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
  const [showDebugPanel, setShowDebugPanel] = useState(false);
  const isDark = theme === 'dark';

  const cardCls = `rounded-lg border p-3 ${
    isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'
  }`;

  const needsSitePermission =
    pageContext?.error && /permission|access/i.test(pageContext.error);

  return (
    <div className="space-y-3 p-3">
      {/* Live Website & Environment Status */}
      <div className={cardCls}>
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
              <Cpu className="h-3 w-3 shrink-0" />
              <span>AI Model</span>
            </div>
            <button
              type="button"
              onClick={() => void onTestConnection()}
              className="font-medium truncate text-left hover:text-sky-400 w-full"
              title="Click to test AI connection"
            >
              {connectionStatus.model || 'Not selected'}
            </button>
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

        {pageContext?.detectedLanguage && pageContext.detectedLanguage !== selectedLanguage && (
          <div className="mt-2 flex items-center justify-between rounded bg-sky-500/10 border border-sky-500/25 px-2 py-1 text-[11px] text-sky-300">
            <span>Page language detected: {pageContext.detectedLanguage}</span>
            <button
              type="button"
              onClick={() => void onSelectLanguage(pageContext.detectedLanguage!)}
              className="font-semibold underline hover:text-sky-200"
            >
              Sync
            </button>
          </div>
        )}

        {needsSitePermission && (
          <div className="mt-2 flex items-center justify-between gap-2 rounded bg-amber-500/10 border border-amber-500/25 px-2 py-1.5 text-[11px] text-amber-300">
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

      {/* Extracted Problem Preview / Editor */}
      <ProblemCard problem={problem} onSaveProblem={onSaveProblem} theme={theme} />

      {/* Execution Status Summary if present */}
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

      {/* Primary Actions */}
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
