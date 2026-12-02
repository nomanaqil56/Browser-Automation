import { Bot, Clock, Code2, ExternalLink, MessageSquare, Trash2 } from 'lucide-react';
import type { AutonomousSessionState, ConversationSession, ExtractedProblem } from '@/shared/types';

interface HistoryPageProps {
  agentHistory: AutonomousSessionState[];
  sessions: ConversationSession[];
  activeSessionId: string | null;
  recentProblems: ExtractedProblem[];
  onSelectSession: (sessionId: string) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onLoadProblemIntoNewSession: (problem: ExtractedProblem) => Promise<void>;
  theme: 'dark' | 'light';
}

export function HistoryPage({
  agentHistory,
  sessions,
  activeSessionId,
  recentProblems,
  onSelectSession,
  onDeleteSession,
  onLoadProblemIntoNewSession,
  theme,
}: HistoryPageProps) {
  const isDark = theme === 'dark';

  return (
    <div className="space-y-4 p-3">
      <section className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Autonomous Agent Runs ({agentHistory.length})
        </h2>
        {agentHistory.length === 0 ? (
          <p className="text-xs text-slate-400">No autonomous workflow runs recorded yet.</p>
        ) : (
          <div className="space-y-1.5">
            {agentHistory.map((run) => {
              const total = run.plan?.tasks.length ?? 0;
              const done =
                run.plan?.tasks.filter((t) => t.status === 'completed').length ?? 0;
              return (
                <div
                  key={run.sessionId}
                  className={`rounded-lg border p-2.5 text-xs ${
                    isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 font-medium truncate">
                      <Bot className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                      <span className="truncate">{run.objective}</span>
                    </span>
                    <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                      {run.status}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-3 text-[10px] text-slate-400">
                    <span>
                      Tasks: {done}/{total}
                    </span>
                    <span>Actions: {run.totalActionsExecuted}</span>
                    <span>{new Date(run.updatedAt).toLocaleString()}</span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Conversation Sessions ({sessions.length})
          </h2>
        </div>

        <div className="space-y-1.5">
          {sessions.map((session) => {
            const isActive = session.id === activeSessionId;
            return (
              <div
                key={session.id}
                className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 transition-colors ${
                  isActive
                    ? 'border-sky-500/50 bg-sky-500/10'
                    : isDark
                      ? 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
              >
                <button
                  type="button"
                  onClick={() => void onSelectSession(session.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="text-xs font-medium truncate">{session.title}</p>
                  <div className="mt-0.5 flex items-center gap-2 text-[10px] text-slate-400">
                    <span className="inline-flex items-center gap-0.5">
                      <Code2 className="h-2.5 w-2.5" />
                      {session.selectedLanguage}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <MessageSquare className="h-2.5 w-2.5" />
                      {session.messages.length}
                    </span>
                    <span className="inline-flex items-center gap-0.5">
                      <Clock className="h-2.5 w-2.5" />
                      {new Date(session.updatedAt).toLocaleDateString()}
                    </span>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => void onDeleteSession(session.id)}
                  title="Delete session"
                  aria-label={`Delete session ${session.title}`}
                  className="rounded p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <section className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          Recent Problems ({recentProblems.length})
        </h2>

        {recentProblems.length === 0 ? (
          <p className="text-xs text-slate-400">No problems recorded yet.</p>
        ) : (
          <div className="space-y-1.5">
            {recentProblems.map((prob) => (
              <div
                key={prob.id}
                className={`flex items-center justify-between gap-2 rounded-lg border p-2.5 ${
                  isDark ? 'border-slate-800 bg-slate-900/50' : 'border-slate-200 bg-white'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium truncate">{prob.title}</p>
                  <p className="text-[10px] text-slate-400 truncate">
                    {prob.platform}
                    {prob.difficulty ? ` · ${prob.difficulty}` : ''}
                  </p>
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => void onLoadProblemIntoNewSession(prob)}
                    className="rounded border border-slate-700 px-2 py-1 text-[11px] text-sky-400 hover:bg-slate-800"
                  >
                    Open
                  </button>
                  {prob.sourceUrl && (
                    <a
                      href={prob.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      title="Open original problem URL"
                      className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
