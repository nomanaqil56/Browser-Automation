import { useState } from 'react';
import { Bug, Download, Play, X } from 'lucide-react';
import type { ExecutionOutputResult } from '@/shared/types';

interface DebugPanelProps {
  workspaceCode: string;
  executionOutput: ExecutionOutputResult | null;
  isGenerating: boolean;
  onPullEditorCode: () => Promise<string | null>;
  onRefreshExecutionOutput: () => Promise<ExecutionOutputResult | null>;
  onRunDebug: (params: {
    code: string;
    compilerOutput: string;
    runtimeErrors: string;
    expectedOutput: string;
    actualOutput: string;
  }) => Promise<void>;
  onClose: () => void;
  theme: 'dark' | 'light';
}

export function DebugPanel({
  workspaceCode,
  executionOutput,
  isGenerating,
  onPullEditorCode,
  onRefreshExecutionOutput,
  onRunDebug,
  onClose,
  theme,
}: DebugPanelProps) {
  const [code, setCode] = useState(workspaceCode);
  const [compilerOutput, setCompilerOutput] = useState(executionOutput?.compilerOutput ?? '');
  const [runtimeErrors, setRuntimeErrors] = useState(executionOutput?.runtimeOutput ?? '');
  const [expectedOutput, setExpectedOutput] = useState(executionOutput?.expectedOutput ?? '');
  const [actualOutput, setActualOutput] = useState(executionOutput?.actualOutput ?? '');
  const isDark = theme === 'dark';

  const inputCls = `w-full rounded-md border px-2.5 py-1.5 text-xs font-mono outline-none ${
    isDark
      ? 'border-zinc-700 bg-zinc-950 text-zinc-100 focus:border-zinc-400'
      : 'border-zinc-300 bg-white text-zinc-900 focus:border-zinc-600'
  }`;

  const handlePull = async () => {
    const pulled = await onPullEditorCode();
    if (typeof pulled === 'string') setCode(pulled);
    const out = await onRefreshExecutionOutput();
    if (out) {
      if (out.compilerOutput) setCompilerOutput(out.compilerOutput);
      if (out.runtimeOutput) setRuntimeErrors(out.runtimeOutput);
      if (out.expectedOutput) setExpectedOutput(out.expectedOutput);
      if (out.actualOutput) setActualOutput(out.actualOutput);
    }
  };

  return (
    <div
      className={`rounded-lg border p-3 space-y-2.5 ${
        isDark ? 'border-zinc-800 bg-zinc-900' : 'border-zinc-300 bg-white'
      }`}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Bug className={`h-4 w-4 ${isDark ? 'text-zinc-200' : 'text-zinc-800'}`} />
          <h3 className="text-xs font-semibold">AI Code Debugger</h3>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void handlePull()}
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] ${
              isDark
                ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
            }`}
          >
            <Download className="h-3 w-3" />
            <span>Pull Page Code & Output</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close debugger"
            className={`rounded p-1 ${isDark ? 'text-zinc-400 hover:bg-zinc-800' : 'text-zinc-600 hover:bg-zinc-100'}`}
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <label className="block space-y-1">
        <span className="text-[11px] text-slate-400">Code to Debug</span>
        <textarea
          rows={5}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="Paste or pull code from page editor..."
          className={inputCls}
        />
      </label>

      <div className="grid grid-cols-1 gap-2">
        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">Compiler Output (optional)</span>
          <textarea
            rows={2}
            value={compilerOutput}
            onChange={(e) => setCompilerOutput(e.target.value)}
            placeholder="Syntax or compiler error message..."
            className={inputCls}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">Runtime Error / Console Output (optional)</span>
          <textarea
            rows={2}
            value={runtimeErrors}
            onChange={(e) => setRuntimeErrors(e.target.value)}
            placeholder="Traceback, exception, or timeout info..."
            className={inputCls}
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Expected Output</span>
            <input
              type="text"
              value={expectedOutput}
              onChange={(e) => setExpectedOutput(e.target.value)}
              className={inputCls}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Actual Output</span>
            <input
              type="text"
              value={actualOutput}
              onChange={(e) => setActualOutput(e.target.value)}
              className={inputCls}
            />
          </label>
        </div>
      </div>

      <button
        type="button"
        disabled={isGenerating || !code.trim()}
        onClick={() =>
          void onRunDebug({
            code,
            compilerOutput,
            runtimeErrors,
            expectedOutput,
            actualOutput,
          })
        }
        className={`w-full inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
          isDark
            ? 'bg-white text-zinc-950 hover:bg-zinc-200'
            : 'bg-zinc-900 text-white hover:bg-zinc-800'
        }`}
      >
        <Play className="h-3.5 w-3.5" />
        <span>{isGenerating ? 'Analyzing...' : 'Analyze & Fix Code'}</span>
      </button>
    </div>
  );
}
