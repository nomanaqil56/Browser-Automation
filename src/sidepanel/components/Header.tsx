import {
  AlertTriangle,
  Loader2,
  OctagonX,
  Plus,
  Settings,
  Sparkles,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { AgentSessionStatus, ConnectionStatusInfo } from '@/shared/types';

export type SidePanelTabId = 'agent' | 'agentmd' | 'workspace' | 'history' | 'settings';

interface HeaderProps {
  connectionStatus: ConnectionStatusInfo;
  agentStatus: AgentSessionStatus | null;
  activeTab: SidePanelTabId;
  onSelectTab: (tab: SidePanelTabId) => void;
  onNewConversation: () => void;
  onOpenSettings: () => void;
  onRetestConnection: () => void;
  onEmergencyStop: () => void;
  theme: 'dark' | 'light';
}

function getStatusBadge(status: ConnectionStatusInfo, isDark: boolean): {
  label: string;
  classes: string;
  Icon: typeof Wifi;
} {
  switch (status.state) {
    case 'connected':
      return {
        label: 'Connected',
        classes: isDark
          ? 'border-zinc-700 bg-zinc-900 text-zinc-100 hover:border-zinc-500'
          : 'border-zinc-300 bg-zinc-100 text-zinc-900 hover:border-zinc-400',
        Icon: Wifi,
      };
    case 'connecting':
      return {
        label: 'Connecting',
        classes: isDark
          ? 'border-zinc-700 bg-zinc-900 text-zinc-300'
          : 'border-zinc-300 bg-zinc-100 text-zinc-700',
        Icon: Loader2,
      };
    case 'auth_failed':
      return {
        label: 'Sign In Needed',
        classes: isDark
          ? 'border-zinc-500 bg-zinc-900 text-white'
          : 'border-zinc-800 bg-zinc-100 text-zinc-950',
        Icon: AlertTriangle,
      };
    case 'model_unavailable':
      return {
        label: 'No Model',
        classes: isDark
          ? 'border-zinc-600 bg-zinc-900 text-zinc-300'
          : 'border-zinc-400 bg-zinc-100 text-zinc-800',
        Icon: AlertTriangle,
      };
    case 'request_failed':
      return {
        label: 'Unavailable',
        classes: isDark
          ? 'border-zinc-700 bg-zinc-900 text-zinc-400'
          : 'border-zinc-300 bg-zinc-100 text-zinc-600',
        Icon: WifiOff,
      };
    case 'disconnected':
    default:
      return {
        label: 'Disconnected',
        classes: isDark
          ? 'border-zinc-800 bg-zinc-950 text-zinc-400'
          : 'border-zinc-200 bg-white text-zinc-500',
        Icon: WifiOff,
      };
  }
}

export function Header({
  connectionStatus,
  agentStatus,
  activeTab,
  onSelectTab,
  onNewConversation,
  onOpenSettings,
  onRetestConnection,
  onEmergencyStop,
  theme,
}: HeaderProps) {
  const isDark = theme === 'dark';
  const badge = getStatusBadge(connectionStatus, isDark);
  const StatusIcon = badge.Icon;

  const isAgentActive =
    agentStatus === 'running' ||
    agentStatus === 'planning' ||
    agentStatus === 'recovering' ||
    agentStatus === 'waiting_approval' ||
    agentStatus === 'waiting_user_input' ||
    agentStatus === 'waiting_context_preview';

  const navItems: Array<{ id: SidePanelTabId; label: string }> = [
    { id: 'agent', label: 'Agent' },
    { id: 'agentmd', label: 'agent.md' },
    { id: 'workspace', label: 'Code' },
    { id: 'history', label: 'History' },
  ];

  const modeLabel =
    connectionStatus.mode === 'gemini_web'
      ? 'Gemini Web'
      : connectionStatus.mode === 'local'
        ? 'Local AI'
        : 'Cloud AI';

  return (
    <header
      className={`shrink-0 border-b ${
        isDark ? 'border-zinc-800/90 bg-zinc-950' : 'border-zinc-200 bg-white'
      }`}
    >
      <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border ${
              isDark
                ? 'border-zinc-700 bg-zinc-900 text-white'
                : 'border-zinc-300 bg-zinc-900 text-white'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <h1
              className={`text-[11px] font-semibold tracking-[0.14em] uppercase truncate ${
                isDark ? 'text-zinc-100' : 'text-zinc-900'
              }`}
            >
              BROWSER-AUTOMATION
            </h1>
            <p className={`text-[10px] truncate ${isDark ? 'text-zinc-500' : 'text-zinc-500'}`}>
              {modeLabel}
              {connectionStatus.model && connectionStatus.mode !== 'gemini_web'
                ? ` · ${connectionStatus.model}`
                : ' · Autonomous Agent'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {isAgentActive && (
            <button
              type="button"
              onClick={onEmergencyStop}
              title="Emergency Stop Agent"
              aria-label="Emergency Stop"
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10px] font-semibold transition-colors ${
                isDark
                  ? 'border-white bg-white text-zinc-950 hover:bg-zinc-200'
                  : 'border-zinc-900 bg-zinc-900 text-white hover:bg-zinc-800'
              }`}
            >
              <OctagonX className="h-3 w-3" />
              <span>Stop</span>
            </button>
          )}

          <button
            type="button"
            onClick={onRetestConnection}
            title={connectionStatus.errorMessage || `${badge.label} (${connectionStatus.endpoint})`}
            aria-label={`AI Status: ${badge.label}`}
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${badge.classes}`}
          >
            <StatusIcon
              className={`h-2.5 w-2.5 ${connectionStatus.state === 'connecting' ? 'animate-spin' : ''}`}
            />
            <span>{badge.label}</span>
          </button>

          <button
            type="button"
            onClick={onNewConversation}
            title="New Session"
            aria-label="New Conversation"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
              isDark
                ? 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white'
                : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Settings"
            aria-label="Settings"
            className={`inline-flex h-7 w-7 items-center justify-center rounded-lg border transition-colors ${
              activeTab === 'settings'
                ? isDark
                  ? 'border-zinc-200 bg-zinc-100 text-zinc-950'
                  : 'border-zinc-900 bg-zinc-900 text-white'
                : isDark
                  ? 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:border-zinc-700 hover:text-white'
                  : 'border-zinc-200 bg-zinc-50 text-zinc-700 hover:bg-zinc-100'
            }`}
          >
            <Settings className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <nav className="flex items-center gap-1 px-3.5 pb-2" aria-label="Main navigation">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                active
                  ? isDark
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'bg-zinc-900 text-white'
                  : isDark
                    ? 'text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
                    : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900'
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
