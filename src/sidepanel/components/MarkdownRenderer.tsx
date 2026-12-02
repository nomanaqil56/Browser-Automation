import { useState } from 'react';
import { Check, Code2, Copy } from 'lucide-react';

interface MarkdownRendererProps {
  content: string;
  onOpenCodeInWorkspace?: (code: string) => void;
  theme: 'dark' | 'light';
}

type Segment =
  | { kind: 'text'; text: string }
  | { kind: 'code'; lang: string; code: string };

function parseSegments(raw: string): Segment[] {
  const segments: Segment[] = [];
  const regex = /```([a-zA-Z0-9+#_-]*)\n([\s\S]*?)```/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(raw)) !== null) {
    if (match.index > lastIdx) {
      segments.push({ kind: 'text', text: raw.slice(lastIdx, match.index) });
    }
    segments.push({
      kind: 'code',
      lang: match[1] || 'code',
      code: (match[2] ?? '').replace(/\n$/, ''),
    });
    lastIdx = match.index + match[0].length;
  }

  if (lastIdx < raw.length) {
    segments.push({ kind: 'text', text: raw.slice(lastIdx) });
  }
  return segments;
}

function renderInlineFormatting(line: string, isDark: boolean) {
  const tokens = line.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith('`') && tok.endsWith('`') && tok.length >= 2) {
      return (
        <code
          key={idx}
          className={`rounded px-1 py-0.5 font-mono text-[11px] ${
            isDark ? 'bg-slate-800 text-sky-300' : 'bg-slate-200 text-sky-800'
          }`}
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    if (tok.startsWith('**') && tok.endsWith('**') && tok.length >= 4) {
      return (
        <strong key={idx} className="font-semibold">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    return <span key={idx}>{tok}</span>;
  });
}

export function MarkdownRenderer({
  content,
  onOpenCodeInWorkspace,
  theme,
}: MarkdownRendererProps) {
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const isDark = theme === 'dark';
  const segments = parseSegments(content);

  const handleCopy = async (code: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedIndex(idx);
      setTimeout(() => setCopiedIndex(null), 1500);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="space-y-2 text-xs leading-relaxed break-words">
      {segments.map((seg, idx) => {
        if (seg.kind === 'code') {
          return (
            <div
              key={idx}
              className={`overflow-hidden rounded-md border ${
                isDark ? 'border-slate-700 bg-slate-950' : 'border-slate-300 bg-slate-900 text-slate-100'
              }`}
            >
              <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900 px-2.5 py-1 text-[10px] text-slate-400">
                <span className="font-mono uppercase">{seg.lang}</span>
                <div className="flex items-center gap-1.5">
                  {onOpenCodeInWorkspace && (
                    <button
                      type="button"
                      onClick={() => onOpenCodeInWorkspace(seg.code)}
                      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-sky-400 hover:bg-slate-800"
                    >
                      <Code2 className="h-3 w-3" />
                      <span>Workspace</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopy(seg.code, idx)}
                    className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-slate-800 hover:text-slate-200"
                  >
                    {copiedIndex === idx ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        <span className="text-emerald-400">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
              <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-5 text-slate-100">
                <code>{seg.code}</code>
              </pre>
            </div>
          );
        }

        const lines = seg.text.split('\n');
        return (
          <div key={idx} className="space-y-1">
            {lines.map((line, lIdx) => {
              if (!line.trim()) return <div key={lIdx} className="h-1" />;
              return (
                <p key={lIdx} className="whitespace-pre-wrap">
                  {renderInlineFormatting(line, isDark)}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
