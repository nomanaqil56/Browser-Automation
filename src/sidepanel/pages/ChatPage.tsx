import { useEffect, useRef, useState } from 'react';
import { RotateCcw, Send, Square } from 'lucide-react';
import type { ChatMessage, ExtractedProblem, SupportedLanguage } from '@/shared/types';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

interface ChatPageProps {
  messages: ChatMessage[];
  problem: ExtractedProblem | null;
  selectedLanguage: SupportedLanguage;
  isGenerating: boolean;
  onSendMessage: (text: string) => Promise<void>;
  onRegenerateLast: () => Promise<void>;
  onStopGeneration: () => Promise<void>;
  onOpenCodeInWorkspace: (code: string) => void;
  theme: 'dark' | 'light';
}

export function ChatPage({
  messages,
  problem,
  selectedLanguage,
  isGenerating,
  onSendMessage,
  onRegenerateLast,
  onStopGeneration,
  onOpenCodeInWorkspace,
  theme,
}: ChatPageProps) {
  const [input, setInput] = useState('');
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const isDark = theme === 'dark';

  const lastMessageContent = messages[messages.length - 1]?.content;

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ behavior: 'smooth' });
  }, [messages.length, lastMessageContent]);

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if (!trimmed || isGenerating) return;
    setInput('');
    await onSendMessage(trimmed);
  };

  const hasUserMessages = messages.some((m) => m.role === 'user');

  return (
    <div className="flex h-full flex-col">
      {/* Context Bar */}
      <div
        className={`shrink-0 border-b px-3 py-1.5 text-[11px] flex items-center justify-between ${
          isDark ? 'border-slate-800 bg-slate-900/40 text-slate-400' : 'border-slate-200 bg-slate-50 text-slate-600'
        }`}
      >
        <span className="truncate">
          {problem ? `Context: ${problem.title}` : 'General coding chat'}
        </span>
        <span className="shrink-0 font-mono text-sky-400">{selectedLanguage}</span>
      </div>

      {/* Messages */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {messages.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-700/70 p-4 text-center text-xs text-slate-400 space-y-1">
            <p className="font-medium text-slate-300">Start a conversation with Browser-Automation</p>
            <p>
              Ask about workflows, algorithms, edge cases, or use Dashboard actions to run autonomous
              tasks and debug code.
            </p>
          </div>
        )}

        {messages.map((msg) => {
          const isUser = msg.role === 'user';
          return (
            <div
              key={msg.id}
              className={`rounded-lg border p-2.5 ${
                isUser
                  ? isDark
                    ? 'ml-6 border-sky-500/30 bg-sky-500/10'
                    : 'ml-6 border-sky-200 bg-sky-50'
                  : msg.error
                    ? 'border-rose-500/40 bg-rose-500/10'
                    : isDark
                      ? 'mr-2 border-slate-800 bg-slate-900/70'
                      : 'mr-2 border-slate-200 bg-white'
              }`}
            >
              <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
                <span className="font-semibold uppercase tracking-wide">
                  {isUser ? 'You' : 'Agent AI'}
                  {msg.actionType && msg.actionType !== 'chat' ? ` · ${msg.actionType}` : ''}
                </span>
                <span>{new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
              </div>

              {msg.isStreaming && !msg.content ? (
                <p className="text-xs text-slate-400 animate-pulse">Generating response...</p>
              ) : (
                <MarkdownRenderer
                  content={msg.content}
                  onOpenCodeInWorkspace={onOpenCodeInWorkspace}
                  theme={theme}
                />
              )}

              {msg.structuredSolution && (
                <div className="mt-2 border-t border-slate-800 pt-2 space-y-1 text-[11px]">
                  {msg.structuredSolution.edgeCases.length > 0 && (
                    <div>
                      <span className="font-semibold text-slate-400">Edge Cases: </span>
                      <span className="text-slate-300">{msg.structuredSolution.edgeCases.join('; ')}</span>
                    </div>
                  )}
                  {msg.structuredSolution.notes.length > 0 && (
                    <div>
                      <span className="font-semibold text-slate-400">Notes: </span>
                      <span className="text-slate-300">{msg.structuredSolution.notes.join(' ')}</span>
                    </div>
                  )}
                </div>
              )}

              {msg.structuredExplanation && (
                <div className="mt-2 border-t border-slate-800 pt-2 space-y-1.5 text-[11px]">
                  <div className="flex gap-3 text-sky-400 font-mono">
                    <span>Time: {msg.structuredExplanation.timeComplexity}</span>
                    <span>Space: {msg.structuredExplanation.spaceComplexity}</span>
                  </div>
                  {msg.structuredExplanation.algorithmWalkthrough.length > 0 && (
                    <ol className="list-decimal pl-4 space-y-0.5 text-slate-300">
                      {msg.structuredExplanation.algorithmWalkthrough.map((step, i) => (
                        <li key={i}>{step}</li>
                      ))}
                    </ol>
                  )}
                  {msg.structuredExplanation.importantVariables.length > 0 && (
                    <div className="space-y-0.5">
                      <span className="font-semibold text-slate-400">Key Variables:</span>
                      <ul className="list-disc pl-4 text-slate-300">
                        {msg.structuredExplanation.importantVariables.map((v, i) => (
                          <li key={i}>
                            <code className="text-sky-300">{v.name}</code>: {v.purpose}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {msg.structuredDebug && (
                <div className="mt-2 border-t border-slate-800 pt-2 space-y-1 text-[11px]">
                  {msg.structuredDebug.changesExplanation.length > 0 && (
                    <div>
                      <span className="font-semibold text-slate-400">Changes Made:</span>
                      <ul className="list-disc pl-4 text-slate-300">
                        {msg.structuredDebug.changesExplanation.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {msg.usage?.totalTokens && (
                <p className="mt-1.5 text-[10px] text-slate-500">
                  Tokens: {msg.usage.totalTokens}
                </p>
              )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* Input Area */}
      <div
        className={`shrink-0 border-t p-2.5 space-y-2 ${
          isDark ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-white'
        }`}
      >
        <div className="flex items-center justify-between">
          {hasUserMessages && !isGenerating ? (
            <button
              type="button"
              onClick={() => void onRegenerateLast()}
              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Regenerate</span>
            </button>
          ) : (
            <span />
          )}

          {isGenerating && (
            <button
              type="button"
              onClick={() => void onStopGeneration()}
              className="inline-flex items-center gap-1 rounded bg-rose-600/20 border border-rose-500/40 px-2 py-0.5 text-[11px] font-medium text-rose-300 hover:bg-rose-600/30"
            >
              <Square className="h-3 w-3 fill-current" />
              <span>Stop generation</span>
            </button>
          )}
        </div>

        <div className="flex gap-2">
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSubmit();
              }
            }}
            placeholder="Ask Browser-Automation AI about the task, code, or edge cases..."
            className={`flex-1 resize-none rounded-lg border px-2.5 py-1.5 text-xs outline-none ${
              isDark
                ? 'border-slate-700 bg-slate-900 text-slate-100 focus:border-sky-500'
                : 'border-slate-300 bg-slate-50 text-slate-900 focus:border-sky-500'
            }`}
          />
          <button
            type="button"
            disabled={isGenerating || !input.trim()}
            onClick={() => void handleSubmit()}
            aria-label="Send message"
            className="inline-flex items-center justify-center rounded-lg bg-sky-600 px-3 text-white hover:bg-sky-500 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}
