import { useRef, useState } from 'react';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  BookOpen,
  Bug,
  Check,
  Copy,
  RefreshCw,
  Wand2,
} from 'lucide-react';
import { checkConstraintCompatibility, estimateStaticComplexity } from '@/coding/complexity-analyzer';
import { SUPPORTED_LANGUAGES } from '@/shared/constants';
import type { EditorDetectionResult, ExtractedProblem, SupportedLanguage } from '@/shared/types';
import { MonacoCodeEditor } from '../components/MonacoCodeEditor';

interface WorkspacePageProps {
  code: string;
  language: SupportedLanguage;
  problem: ExtractedProblem | null;
  editorDetection: EditorDetectionResult | null;
  isGenerating: boolean;
  onChangeCode: (code: string) => void;
  onSelectLanguage: (lang: SupportedLanguage) => Promise<void>;
  onPullFromPage: () => Promise<string | null>;
  onInsertToPage: () => Promise<void>;
  onRegenerateSolution: () => Promise<void>;
  onExplainCode: () => Promise<void>;
  onOpenDebug: () => void;
  theme: 'dark' | 'light';
}

export function WorkspacePage({
  code,
  language,
  problem,
  editorDetection,
  isGenerating,
  onChangeCode,
  onSelectLanguage,
  onPullFromPage,
  onInsertToPage,
  onRegenerateSolution,
  onExplainCode,
  onOpenDebug,
  theme,
}: WorkspacePageProps) {
  const [copied, setCopied] = useState(false);
  const editorActionsRef = useRef<{ format: () => void } | null>(null);
  const isDark = theme === 'dark';

  const complexity = code.trim() ? estimateStaticComplexity(code, language) : null;
  const constraintWarning = complexity ? checkConstraintCompatibility(problem, complexity.estimatedTime) : null;

  const handleCopy = async () => {
    if (!code.trim()) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable
    }
  };

  const btnCls = `inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50 ${
    isDark
      ? 'border-zinc-800 bg-zinc-900 text-zinc-200 hover:bg-zinc-800'
      : 'border-zinc-300 bg-white text-zinc-800 hover:bg-zinc-100'
  }`;

  return (
    <div className="flex h-full flex-col p-3.5 gap-2.5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 shrink-0">
        <div className="flex items-center gap-1.5">
          <select
            aria-label="Workspace Language"
            value={language}
            onChange={(e) => void onSelectLanguage(e.target.value as SupportedLanguage)}
            className={`rounded-md border px-2 py-1 text-xs font-medium outline-none ${
              isDark
                ? 'border-zinc-800 bg-zinc-900 text-zinc-100'
                : 'border-zinc-300 bg-white text-zinc-900'
            }`}
          >
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => editorActionsRef.current?.format()}
            title="Format Code"
            className={btnCls}
          >
            <Wand2 className="h-3 w-3" />
            <span>Format</span>
          </button>

          <button
            type="button"
            disabled={!code.trim()}
            onClick={() => void handleCopy()}
            className={btnCls}
          >
            {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
            <span>{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onPullFromPage()}
            title="Read code from active webpage editor"
            className={btnCls}
          >
            <ArrowDownToLine className="h-3 w-3" />
            <span>Read Page</span>
          </button>

          <button
            type="button"
            disabled={!code.trim() || (editorDetection?.detected && !editorDetection.supportsDirectInsertion)}
            onClick={() => void onInsertToPage()}
            title={
              editorDetection?.detected
                ? editorDetection.supportsDirectInsertion
                  ? `Insert into ${editorDetection.kind} editor`
                  : editorDetection.reason
                : 'Insert into detected page editor'
            }
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50 ${
              isDark
                ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                : 'bg-zinc-900 text-white hover:bg-zinc-800'
            }`}
          >
            <ArrowUpFromLine className="h-3 w-3" />
            <span>Insert into Editor</span>
          </button>
        </div>
      </div>

      {/* Editor integration notice if page editor is restricted or missing */}
      {editorDetection && !editorDetection.supportsDirectInsertion && (
        <div className="shrink-0 rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-[11px] text-zinc-300">
          {editorDetection.reason ||
            'Direct page insertion is disabled or restricted on this site. You can review and copy code here.'}
        </div>
      )}

      {/* Monaco Editor Container */}
      <div className="flex-1 min-h-[260px]">
        <MonacoCodeEditor
          value={code}
          language={language}
          theme={theme}
          onChange={onChangeCode}
          onMountActions={(actions) => {
            editorActionsRef.current = actions;
          }}
        />
      </div>

      {/* Complexity & Action Footer */}
      <div className="shrink-0 space-y-2">
        {complexity && (
          <div
            className={`flex items-center justify-between rounded-md border px-2.5 py-1.5 text-[11px] ${
              isDark ? 'border-zinc-800 bg-zinc-900/60 text-zinc-400' : 'border-zinc-200 bg-zinc-50 text-zinc-600'
            }`}
          >
            <span>
              Heuristic estimate: <code className={isDark ? 'text-zinc-200' : 'text-zinc-900'}>{complexity.estimatedTime}</code> time ·{' '}
              <code className={isDark ? 'text-zinc-200' : 'text-zinc-900'}>{complexity.estimatedSpace}</code> space
            </span>
          </div>
        )}

        {constraintWarning && (
          <div className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300">
            {constraintWarning}
          </div>
        )}

        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            disabled={isGenerating || !problem}
            onClick={() => void onRegenerateSolution()}
            className={btnCls + ' justify-center'}
          >
            <RefreshCw className="h-3 w-3" />
            <span>Regenerate</span>
          </button>
          <button
            type="button"
            disabled={isGenerating || !code.trim()}
            onClick={() => void onExplainCode()}
            className={btnCls + ' justify-center'}
          >
            <BookOpen className="h-3 w-3" />
            <span>Explain</span>
          </button>
          <button
            type="button"
            disabled={!code.trim()}
            onClick={onOpenDebug}
            className={btnCls + ' justify-center'}
          >
            <Bug className="h-3 w-3" />
            <span>Debug</span>
          </button>
        </div>
      </div>
    </div>
  );
}
