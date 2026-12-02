import { Plus, Settings, Terminal, Wifi, WifiOff, AlertTriangle, Loader2 } from 'lucide-react';
import type { ConnectionStatusInfo } from '@/shared/types';

interface HeaderProps {
  connectionStatus: ConnectionStatusInfo;
  activeTab: 'dashboard' | 'chat' | 'workspace' | 'history' | 'settings';
  onSelectTab: (tab: HeaderProps['activeTab']) => void;
  onNewConversation: () => void;
  onOpenSettings: () => void;
  onRetestConnection: () => void;
  theme: 'dark' | 'light';
}

function getStatusBadge(status: ConnectionStatusInfo): {
  label: string;
  classes: string;
  Icon: typeof Wifi;
} {
  switch (status.state) {
    case 'connected':
      return {
        label: 'Connected',
        classes: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
        Icon: Wifi,
      };
    case 'connecting':
      return {
        label: 'Connecting',
        classes: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
        Icon: Loader2,
      };
    case 'auth_failed':
      return {
        label: 'Auth Failed',
        classes: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
        Icon: AlertTriangle,
      };
    case 'model_unavailable':
      return {
        label: 'No Model',
        classes: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
        Icon: AlertTriangle,
      };
    case 'request_failed':
      return {
        label: 'Failed',
        classes: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
        Icon: WifiOff,
      };
    case 'disconnected':
    default:
      return {
        label: 'Disconnected',
        classes: 'bg-slate-500/15 text-slate-400 border-slate-500/30',
        Icon: WifiOff,
      };
  }
}

export function Header({
  connectionStatus,
  activeTab,
  onSelectTab,
  onNewConversation,
  onOpenSettings,
  onRetestConnection,
  theme,
}: HeaderProps) {
  const badge = getStatusBadge(connectionStatus);
  const StatusIcon = badge.Icon;
  const isDark = theme === 'dark';

  const navItems: Array<{ id: HeaderProps['activeTab']; label: string }> = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'chat', label: 'Chat' },
    { id: 'workspace', label: 'Code' },
    { id: 'history', label: 'History' },
  ];

  return (
    <header
      className={`shrink-0 border-b ${
        isDark ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-white'
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-sky-500/15 border border-sky-500/30 text-sky-400">
            <Terminal className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <h1
              className={`text-xs font-bold tracking-wider uppercase truncate ${
                isDark ? 'text-slate-100' : 'text-slate-900'
              }`}
            >
              CODEPILOT AI
            </h1>
            <p className="text-[10px] text-slate-400 truncate">
              {connectionStatus.mode === 'local' ? 'Local LM Studio' : 'Cloud AI'}
              {connectionStatus.model ? ` · ${connectionStatus.model}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onRetestConnection}
            title={connectionStatus.errorMessage || `${badge.label} (${connectionStatus.endpoint})`}
            aria-label={`AI Status: ${badge.label}`}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${badge.classes}`}
          >
            <StatusIcon
              className={`h-3 w-3 ${connectionStatus.state === 'connecting' ? 'animate-spin' : ''}`}
            />
            <span>{badge.label}</span>
          </button>

          <button
            type="button"
            onClick={onNewConversation}
            title="New Conversation"
            aria-label="New Conversation"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
              isDark
                ? 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
              activeTab === 'settings'
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                : isDark
                  ? 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <nav className="flex items-center gap-1 px-3 pb-2" aria-label="Main navigation">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                active
                  ? isDark
                    ? 'bg-slate-800 text-sky-400 border border-slate-700'
                    : 'bg-sky-50 text-sky-700 border border-sky-200'
                  : isDark
                    ? 'text-slate-400 hover:text-slate-200 hover:bg-slate-900 border border-transparent'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-transparent'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
