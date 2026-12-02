import { useRef, useState } from 'react';
import { FileText, RotateCcw, Save, ShieldCheck, Upload } from 'lucide-react';
import type { AgentInstructions } from '@/shared/types';

interface AgentMdPageProps {
  markdown: string;
  parsed: AgentInstructions;
  onSaveMarkdown: (markdown: string) => Promise<unknown>;
  onResetDefault: () => Promise<unknown>;
  theme: 'dark' | 'light';
}

export function AgentMdPage({
  markdown,
  parsed,
  onSaveMarkdown,
  onResetDefault,
  theme,
}: AgentMdPageProps) {
  const [draft, setDraft] = useState(markdown);
  const [dirty, setDirty] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isDark = theme === 'dark';

  const cardCls = `rounded-lg border p-3 ${
    isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'
  }`;

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    const text = await file.text();
    setDraft(text);
    setDirty(true);
  };

  return (
    <div className="space-y-3 p-3">
      <div className={cardCls}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <FileText className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="text-xs font-semibold">Primary Task Instruction (agent.md)</h2>
              <p className="text-[11px] text-slate-400">
                Trusted local rules loaded before every autonomous session.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <input
              ref={fileInputRef}
              type="file"
              accept=".md,.txt,text/markdown"
              className="hidden"
              onChange={(e) => void handleFileUpload(e.target.files?.[0])}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-800"
            >
              <Upload className="h-3 w-3" />
              <span>Load .md</span>
            </button>
            <button
              type="button"
              onClick={() =>
                void onResetDefault().then(() => {
                  setDirty(false);
                })
              }
              title="Reset to default agent.md"
              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-800"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Default</span>
            </button>
          </div>
        </div>

        <textarea
          aria-label="agent.md editor"
          rows={14}
          value={dirty ? draft : markdown}
          onChange={(e) => {
            setDraft(e.target.value);
            setDirty(true);
          }}
          className={`mt-2.5 w-full rounded-md border p-2.5 font-mono text-[11px] leading-relaxed outline-none ${
            isDark
              ? 'border-slate-700 bg-slate-950 text-slate-100 focus:border-sky-500'
              : 'border-slate-300 bg-slate-50 text-slate-900 focus:border-sky-500'
          }`}
        />

        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            {dirty ? 'Unsaved changes' : 'Synced with local storage'}
          </span>
          <button
            type="button"
            onClick={() =>
              void onSaveMarkdown(dirty ? draft : markdown).then(() => {
                setDirty(false);
              })
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Save agent.md</span>
          </button>
        </div>
      </div>

      {/* Parsed Instruction Summary */}
      <div className={cardCls + ' space-y-2 text-[11px]'}>
        <div className="flex items-center gap-1.5 font-semibold text-emerald-400">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Parsed Policy Summary</span>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div>
            <span className="text-slate-400">Identity:</span>{' '}
            <span className="font-medium">{parsed.identity.name}</span>
          </div>
          <div>
            <span className="text-slate-400">Max Retries:</span>{' '}
            <span className="font-mono">{parsed.errorRecoveryPolicies.maxActionRetries}</span>
          </div>
          <div>
            <span className="text-slate-400">Max Context:</span>{' '}
            <span className="font-mono">{parsed.aiCommunicationRules.maxContextChars} chars</span>
          </div>
          <div>
            <span className="text-slate-400">Approval Required:</span>{' '}
            <span className="font-mono">
              {parsed.browserPermissions.requireApprovalActions.join(', ') || 'None'}
            </span>
          </div>
        </div>

        <div>
          <span className="text-slate-400">Allowed Origins:</span>{' '}
          <span className="font-mono text-sky-300">
            {parsed.browserPermissions.allowedOrigins.join(', ')}
          </span>
        </div>
        <div>
          <span className="text-slate-400">Safety Invariants:</span>{' '}
          <span>No credential extraction · No anti-cheat bypass · No assessment auto-submit</span>
        </div>

        {parsed.conflicts.length > 0 && (
          <div className="rounded border border-rose-500/40 bg-rose-500/10 p-2 text-rose-300 space-y-0.5">
            <div className="font-semibold">Policy Conflicts Detected:</div>
            {parsed.conflicts.map((c, i) => (
              <p key={i}>• {c}</p>
            ))}
          </div>
        )}

        {parsed.warnings.length > 0 && (
          <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-amber-300">
            {parsed.warnings.map((w, i) => (
              <p key={i}>• {w}</p>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
