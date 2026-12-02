import { useState } from 'react';
import { AlertCircle, Check, Edit3, Eye } from 'lucide-react';
import type { ExtractedProblem } from '@/shared/types';

interface ProblemCardProps {
  problem: ExtractedProblem | null;
  onSaveProblem: (updated: ExtractedProblem) => Promise<void>;
  theme: 'dark' | 'light';
}

export function ProblemCard({ problem, onSaveProblem, theme }: ProblemCardProps) {
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [title, setTitle] = useState(problem?.title ?? '');
  const [statement, setStatement] = useState(problem?.statement ?? '');
  const [inputFormat, setInputFormat] = useState(problem?.inputFormat ?? '');
  const [outputFormat, setOutputFormat] = useState(problem?.outputFormat ?? '');
  const [constraintsText, setConstraintsText] = useState(problem?.constraints.join('\n') ?? '');

  const isDark = theme === 'dark';

  const openEditor = () => {
    setTitle(problem?.title ?? '');
    setStatement(problem?.statement ?? '');
    setInputFormat(problem?.inputFormat ?? '');
    setOutputFormat(problem?.outputFormat ?? '');
    setConstraintsText(problem?.constraints.join('\n') ?? '');
    setEditing(true);
  };

  const handleSave = async () => {
    const base: ExtractedProblem = problem ?? {
      id: `manual-${Date.now()}`,
      sourceUrl: '',
      platform: 'Manual Entry',
      title: 'Untitled Problem',
      statement: '',
      inputFormat: '',
      outputFormat: '',
      constraints: [],
      examples: [],
      sampleTestCases: [],
      detectedLanguage: null,
      extractedAt: Date.now(),
      extractionWarnings: [],
    };

    await onSaveProblem({
      ...base,
      title: title.trim() || 'Untitled Problem',
      statement: statement.trim(),
      inputFormat: inputFormat.trim(),
      outputFormat: outputFormat.trim(),
      constraints: constraintsText
        .split('\n')
        .map((c) => c.trim())
        .filter(Boolean),
      extractionWarnings: [],
    });
    setEditing(false);
  };

  if (!problem && !editing) {
    return (
      <div
        className={`rounded-lg border p-2.5 ${
          isDark ? 'border-zinc-800 bg-zinc-900/60' : 'border-zinc-200 bg-zinc-50'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <p className={`text-[11px] ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>
            No coding problem extracted on this tab.
          </p>
          <button
            type="button"
            onClick={openEditor}
            className={`shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium ${
              isDark
                ? 'border-zinc-700 text-zinc-200 hover:bg-zinc-800'
                : 'border-zinc-300 text-zinc-800 hover:bg-zinc-200'
            }`}
          >
            Enter Manually
          </button>
        </div>
      </div>
    );
  }

  if (editing) {
    const inputCls = `w-full rounded-md border px-2.5 py-1.5 text-xs outline-none ${
      isDark
        ? 'border-zinc-700 bg-zinc-950 text-zinc-100 focus:border-zinc-400'
        : 'border-zinc-300 bg-white text-zinc-900 focus:border-zinc-600'
    }`;
    return (
      <div
        className={`space-y-2.5 rounded-lg border p-3 ${
          isDark ? 'border-zinc-700 bg-zinc-900' : 'border-zinc-300 bg-white'
        }`}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold">Edit Problem Details</span>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => setEditing(false)}
              className={`rounded px-2 py-1 text-[11px] ${
                isDark ? 'text-zinc-400 hover:bg-zinc-800' : 'text-zinc-600 hover:bg-zinc-100'
              }`}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-medium ${
                isDark
                  ? 'bg-white text-zinc-950 hover:bg-zinc-200'
                  : 'bg-zinc-900 text-white hover:bg-zinc-800'
              }`}
            >
              <Check className="h-3 w-3" />
              Save
            </button>
          </div>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">Title</span>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Problem title"
            className={inputCls}
          />
        </label>

        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">Problem Statement</span>
          <textarea
            rows={4}
            value={statement}
            onChange={(e) => setStatement(e.target.value)}
            placeholder="Describe the problem statement..."
            className={inputCls}
          />
        </label>

        <div className="grid grid-cols-2 gap-2">
          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">Input Format</span>
            <textarea
              rows={2}
              value={inputFormat}
              onChange={(e) => setInputFormat(e.target.value)}
              className={inputCls}
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">Output Format</span>
            <textarea
              rows={2}
              value={outputFormat}
              onChange={(e) => setOutputFormat(e.target.value)}
              className={inputCls}
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] text-slate-400">Constraints (one per line)</span>
          <textarea
            rows={2}
            value={constraintsText}
            onChange={(e) => setConstraintsText(e.target.value)}
            className={inputCls}
          />
        </label>
      </div>
    );
  }

  return (
    <div
      className={`rounded-lg border p-3 space-y-2 ${
        isDark ? 'border-zinc-800 bg-zinc-900/70' : 'border-zinc-200 bg-white'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h2
              className={`text-xs font-semibold truncate ${
                isDark ? 'text-zinc-100' : 'text-zinc-900'
              }`}
            >
              {problem!.title}
            </h2>
            {problem!.difficulty && (
              <span
                className={`rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${
                  isDark
                    ? 'bg-zinc-800 border-zinc-700 text-zinc-200'
                    : 'bg-zinc-100 border-zinc-300 text-zinc-800'
                }`}
              >
                {problem!.difficulty}
              </span>
            )}
          </div>
          <p className="text-[11px] text-zinc-500 truncate">
            {problem!.platform}
            {problem!.examples.length > 0 ? ` · ${problem!.examples.length} example(s)` : ''}
          </p>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            title={expanded ? 'Collapse preview' : 'Preview extracted problem'}
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] ${
              isDark
                ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                : 'border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Eye className="h-3 w-3" />
            <span>{expanded ? 'Hide' : 'Preview'}</span>
          </button>
          <button
            type="button"
            onClick={openEditor}
            title="Edit extracted problem"
            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] ${
              isDark
                ? 'border-slate-700 text-slate-300 hover:bg-slate-800'
                : 'border-slate-300 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Edit3 className="h-3 w-3" />
            <span>Edit</span>
          </button>
        </div>
      </div>

      {problem!.extractionWarnings.length > 0 && (
        <div className="flex items-start gap-1.5 rounded bg-amber-500/10 border border-amber-500/25 px-2 py-1.5 text-[11px] text-amber-300">
          <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
          <span>{problem!.extractionWarnings[0]}</span>
        </div>
      )}

      {expanded && (
        <div
          className={`space-y-2 border-t pt-2 text-[11px] ${
            isDark ? 'border-slate-800 text-slate-300' : 'border-slate-200 text-slate-700'
          }`}
        >
          <div>
            <span className="font-semibold text-slate-400">Statement: </span>
            <p className="whitespace-pre-wrap mt-0.5">{problem!.statement}</p>
          </div>
          {problem!.inputFormat && (
            <div>
              <span className="font-semibold text-slate-400">Input: </span>
              <p className="whitespace-pre-wrap mt-0.5">{problem!.inputFormat}</p>
            </div>
          )}
          {problem!.outputFormat && (
            <div>
              <span className="font-semibold text-slate-400">Output: </span>
              <p className="whitespace-pre-wrap mt-0.5">{problem!.outputFormat}</p>
            </div>
          )}
          {problem!.constraints.length > 0 && (
            <div>
              <span className="font-semibold text-slate-400">Constraints:</span>
              <ul className="list-disc pl-4 mt-0.5 space-y-0.5">
                {problem!.constraints.map((c, i) => (
                  <li key={i}>{c}</li>
                ))}
              </ul>
            </div>
          )}
          {problem!.examples.map((ex, i) => (
            <div
              key={i}
              className={`rounded border p-2 font-mono text-[10px] ${
                isDark ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div>
                <span className="text-slate-400">Input {i + 1}:</span> {ex.input}
              </div>
              <div>
                <span className="text-slate-400">Output {i + 1}:</span> {ex.output}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
