import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  Shield,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  getGrantedPermissionsSummary,
  requestOriginPermission,
  revokeOriginPermission,
} from '@/background/permissions';
import { CLOUD_PROVIDER_PRESETS, SUPPORTED_LANGUAGES } from '@/shared/constants';
import type {
  ActivityLogEntry,
  BrowserTabInfo,
  CloudProviderPreset,
  ConnectionStatusInfo,
  ConversationSession,
  ExtensionSettings,
  GeminiTabStatus,
  NativeCompanionStatus,
  PageContextSnapshot,
  PrivacySharingPolicy,
  ProviderAvailabilityInfo,
  SupportedLanguage,
} from '@/shared/types';
import { isVisionModelId } from '@/ai/vision-capability';
import { clearLocalAgentLogs } from '@/storage/agent-storage';
import { exportSessionsToJson, exportSessionsToMarkdown } from '@/storage/history';
import { exportSettingsJson, importSettingsJson } from '@/storage/settings';

interface SettingsPageProps {
  settings: ExtensionSettings;
  connectionStatus: ConnectionStatusInfo;
  geminiStatus: GeminiTabStatus | null;
  companionStatus?: NativeCompanionStatus | null;
  providerAvailability?: ProviderAvailabilityInfo | null;
  browserTabs: BrowserTabInfo[];
  pageContext: PageContextSnapshot | null;
  sessions: ConversationSession[];
  recentProblemCount: number;
  localAgentLogs: ActivityLogEntry[];
  onSaveSettings: (next: ExtensionSettings, retestAi?: boolean) => Promise<ExtensionSettings>;
  onDiscoverModels: () => Promise<unknown>;
  onOpenGeminiTab: () => Promise<void>;
  onRefreshCompanion?: (verifyCapture?: boolean) => Promise<unknown>;
  onClearHistory: () => Promise<void>;
  theme: 'dark' | 'light';
}

function triggerDownload(filename: string, content: string, mime = 'application/json') {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function SettingsPage({
  settings,
  connectionStatus,
  geminiStatus,
  companionStatus,
  browserTabs,
  pageContext,
  sessions,
  recentProblemCount,
  localAgentLogs,
  onSaveSettings,
  onDiscoverModels,
  onOpenGeminiTab,
  onRefreshCompanion,
  onClearHistory,
  theme,
}: SettingsPageProps) {
  const [section, setSection] = useState<'ai' | 'agent' | 'browser' | 'privacy' | 'storage'>('ai');
  const [draft, setDraft] = useState<ExtensionSettings>(settings);
  const [discovering, setDiscovering] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [importText, setImportText] = useState('');
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const [copiedHostCmd, setCopiedHostCmd] = useState(false);
  const [permissionsInfo, setPermissionsInfo] = useState<{ permissions: string[]; origins: string[] }>({
    permissions: [],
    origins: [],
  });

  const isDark = theme === 'dark';

  const refreshPerms = () => {
    void getGrantedPermissionsSummary().then((info) => setPermissionsInfo(info));
  };

  useEffect(() => {
    let active = true;
    if (section === 'browser') {
      void getGrantedPermissionsSummary().then((info) => {
        if (active) setPermissionsInfo(info);
      });
    }
    return () => {
      active = false;
    };
  }, [section]);

  const inputCls = `w-full rounded-lg border px-2.5 py-1.5 text-xs outline-none ${
    isDark
      ? 'border-zinc-800 bg-zinc-950 text-zinc-100 focus:border-zinc-500'
      : 'border-zinc-300 bg-white text-zinc-900 focus:border-zinc-600'
  }`;

  const primaryBtn = `inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors ${
    isDark
      ? 'bg-white text-zinc-950 hover:bg-zinc-200'
      : 'bg-zinc-900 text-white hover:bg-zinc-800'
  }`;

  const subtleCard = `rounded-xl border p-2.5 ${
    isDark ? 'border-zinc-800 bg-zinc-900/50' : 'border-zinc-200 bg-white'
  }`;

  const subtleBtn = `inline-flex items-center justify-center gap-1 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
    isDark
      ? 'border-zinc-800 text-zinc-200 hover:bg-zinc-800'
      : 'border-zinc-300 text-zinc-800 hover:bg-zinc-100'
  }`;

  const activeMode = draft.ai.mode;
  const activeConfig = activeMode === 'cloud' ? draft.ai.cloud : draft.ai.local;
  const geminiTabs = browserTabs.filter((t) => t.isGemini);

  const updateActiveAI = (patch: Partial<ExtensionSettings['ai']['local']>) => {
    if (activeMode === 'cloud') {
      setDraft({
        ...draft,
        ai: { ...draft.ai, cloud: { ...draft.ai.cloud, ...patch } },
      });
    } else {
      setDraft({
        ...draft,
        ai: { ...draft.ai, local: { ...draft.ai.local, ...patch } },
      });
    }
  };

  const handleCloudPresetChange = (preset: CloudProviderPreset) => {
    const meta = CLOUD_PROVIDER_PRESETS[preset];
    setDraft({
      ...draft,
      ai: {
        ...draft.ai,
        cloud: {
          ...draft.ai.cloud,
          preset,
          endpoint: meta.endpoint || draft.ai.cloud.endpoint,
          model: meta.defaultModel || draft.ai.cloud.model,
        },
      },
    });
  };

  const handleSaveAndTest = async () => {
    setSettingsMsg(null);
    await onSaveSettings(draft, true);
    setSettingsMsg('Settings saved and connection checked.');
  };

  const handleDiscover = async () => {
    setDiscovering(true);
    setSettingsMsg(null);
    try {
      await onSaveSettings(draft, false);
      await onDiscoverModels();
      setSettingsMsg('Model list refreshed from provider.');
    } catch (err) {
      setSettingsMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscovering(false);
    }
  };

  const handleImportSettings = async () => {
    if (!importText.trim()) return;
    try {
      const imported = await importSettingsJson(importText);
      setDraft(imported);
      await onSaveSettings(imported, true);
      setImportText('');
      setSettingsMsg('Settings imported.');
    } catch (err) {
      setSettingsMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const subTabs: Array<{ id: typeof section; label: string }> = [
    { id: 'ai', label: 'AI' },
    { id: 'agent', label: 'Limits' },
    { id: 'browser', label: 'Browser' },
    { id: 'privacy', label: 'Privacy' },
    { id: 'storage', label: 'Storage' },
  ];

  return (
    <div className="p-3.5 space-y-3">
      {/* Sub-navigation */}
      <div
        className={`grid grid-cols-5 gap-1 rounded-xl border p-1 ${
          isDark ? 'border-zinc-800 bg-zinc-900/50' : 'border-zinc-200 bg-zinc-100'
        }`}
      >
        {subTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`rounded-lg py-1 text-[11px] font-medium transition-colors ${
              section === t.id
                ? isDark
                  ? 'bg-zinc-100 text-zinc-950 font-semibold'
                  : 'bg-zinc-900 text-white font-semibold'
                : isDark
                  ? 'text-zinc-400 hover:text-zinc-200'
                  : 'text-zinc-600 hover:text-zinc-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {settingsMsg && (
        <div
          className={`rounded-lg border px-2.5 py-1.5 text-[11px] ${
            isDark
              ? 'border-zinc-700 bg-zinc-900 text-zinc-200'
              : 'border-zinc-300 bg-white text-zinc-800'
          }`}
        >
          {settingsMsg}
        </div>
      )}

      {/* AI & GEMINI TAB SETTINGS */}
      {section === 'ai' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-1.5">
            <button
              type="button"
              onClick={() => setDraft({ ...draft, ai: { ...draft.ai, mode: 'gemini_web' } })}
              className={`rounded-lg border py-2 px-1 text-[11px] font-medium transition-colors ${
                activeMode === 'gemini_web'
                  ? isDark
                    ? 'border-white bg-zinc-900 text-white'
                    : 'border-zinc-900 bg-zinc-900 text-white'
                  : isDark
                    ? 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    : 'border-zinc-200 text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Gemini Web
            </button>
            <button
              type="button"
              onClick={() => setDraft({ ...draft, ai: { ...draft.ai, mode: 'local' } })}
              className={`rounded-lg border py-2 px-1 text-[11px] font-medium transition-colors ${
                activeMode === 'local'
                  ? isDark
                    ? 'border-white bg-zinc-900 text-white'
                    : 'border-zinc-900 bg-zinc-900 text-white'
                  : isDark
                    ? 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    : 'border-zinc-200 text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Local AI
            </button>
            <button
              type="button"
              onClick={() => setDraft({ ...draft, ai: { ...draft.ai, mode: 'cloud' } })}
              className={`rounded-lg border py-2 px-1 text-[11px] font-medium transition-colors ${
                activeMode === 'cloud'
                  ? isDark
                    ? 'border-white bg-zinc-900 text-white'
                    : 'border-zinc-900 bg-zinc-900 text-white'
                  : isDark
                    ? 'border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    : 'border-zinc-200 text-zinc-600 hover:text-zinc-900'
              }`}
            >
              Cloud API
            </button>
          </div>

          {activeMode === 'gemini_web' ? (
            <div className="space-y-2.5">
              <div className={subtleCard + ' text-[11px] space-y-1'}>
                <div className="font-semibold">Free Gemini Browser Login Mode</div>
                <p className="text-zinc-400">
                  Uses your existing logged-in <code className="font-mono">gemini.google.com</code>{' '}
                  tab without requiring an API key or paid subscription.
                </p>
                <button
                  type="button"
                  onClick={() => void onOpenGeminiTab()}
                  className="inline-flex items-center gap-1 underline"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>Open / Focus Gemini Tab</span>
                </button>
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Preferred Gemini Tab</span>
                <select
                  value={draft.ai.geminiWeb.preferredTabId ?? ''}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ai: {
                        ...draft.ai,
                        geminiWeb: {
                          ...draft.ai.geminiWeb,
                          preferredTabId: e.target.value ? Number.parseInt(e.target.value, 10) : null,
                        },
                      },
                    })
                  }
                  className={inputCls}
                >
                  <option value="">Auto-detect open Gemini tab</option>
                  {geminiTabs.map((t) => (
                    <option key={t.id} value={t.id}>
                      Tab #{t.id}: {t.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">Response Timeout (ms)</span>
                <input
                  type="number"
                  step="5000"
                  min="10000"
                  max="300000"
                  value={draft.ai.geminiWeb.responseTimeoutMs}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ai: {
                        ...draft.ai,
                        geminiWeb: {
                          ...draft.ai.geminiWeb,
                          responseTimeoutMs: Number.parseInt(e.target.value, 10) || 90000,
                        },
                      },
                    })
                  }
                  className={inputCls}
                />
              </label>

              <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
                <span>Auto-open Gemini tab if none found</span>
                <input
                  type="checkbox"
                  checked={draft.ai.geminiWeb.autoOpenTab}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ai: {
                        ...draft.ai,
                        geminiWeb: { ...draft.ai.geminiWeb, autoOpenTab: e.target.checked },
                      },
                    })
                  }
                />
              </label>

              <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
                <span>Start fresh Gemini chat per task</span>
                <input
                  type="checkbox"
                  checked={draft.ai.geminiWeb.startFreshChatPerTask}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      ai: {
                        ...draft.ai,
                        geminiWeb: {
                          ...draft.ai.geminiWeb,
                          startFreshChatPerTask: e.target.checked,
                        },
                      },
                    })
                  }
                />
              </label>

              <div className={subtleCard + ' text-[11px] space-y-0.5'}>
                <div className="font-semibold">
                  Gemini Status: {geminiStatus?.state ?? connectionStatus.state}
                </div>
                {geminiStatus?.errorMessage && (
                  <p className="text-zinc-400">{geminiStatus.errorMessage}</p>
                )}
              </div>
            </div>
          ) : (
            <>
              {activeMode === 'cloud' && (
                <label className="block space-y-1">
                  <span className="text-[11px] text-zinc-400">Cloud Provider</span>
                  <select
                    value={draft.ai.cloud.preset}
                    onChange={(e) => handleCloudPresetChange(e.target.value as CloudProviderPreset)}
                    className={inputCls}
                  >
                    {Object.entries(CLOUD_PROVIDER_PRESETS).map(([key, meta]) => (
                      <option key={key} value={key}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">OpenAI-Compatible Base Endpoint</span>
                <input
                  type="url"
                  value={activeConfig.endpoint}
                  onChange={(e) => updateActiveAI({ endpoint: e.target.value })}
                  placeholder="http://127.0.0.1:1234/v1"
                  className={inputCls}
                />
              </label>

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-zinc-400">Model</span>
                  <button
                    type="button"
                    disabled={discovering}
                    onClick={() => void handleDiscover()}
                    className="inline-flex items-center gap-1 text-[11px] underline disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3 w-3 ${discovering ? 'animate-spin' : ''}`} />
                    <span>Discover Models</span>
                  </button>
                </div>

                {connectionStatus.availableModels.length > 0 && (
                  <select
                    aria-label="Discovered Models"
                    value={activeConfig.model}
                    onChange={(e) => updateActiveAI({ model: e.target.value })}
                    className={inputCls}
                  >
                    <option value="">-- Select discovered model --</option>
                    {connectionStatus.availableModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                )}

                <input
                  type="text"
                  value={activeConfig.model}
                  onChange={(e) => updateActiveAI({ model: e.target.value })}
                  placeholder={
                    activeMode === 'cloud'
                      ? 'e.g. gemini-2.5-flash or gpt-4o-mini'
                      : 'e.g. qwen2.5-vl-7b-instruct'
                  }
                  className={inputCls}
                />

                {activeConfig.model.trim() && (
                  <p className="text-[10px] text-zinc-400">
                    {isVisionModelId(activeConfig.model)
                      ? 'Vision capable: supports screenshot-based Visual Computer Use.'
                      : 'Text-only model: Visual Computer Use requires a vision model (gemini-2.5-flash, gpt-4o-mini, or local Qwen2.5-VL).'}
                  </p>
                )}
              </div>

              <label className="block space-y-1">
                <span className="text-[11px] text-zinc-400">
                  API Key {activeMode === 'local' ? '(optional for local servers)' : '(stored locally only)'}
                </span>
                <input
                  type="password"
                  value={activeConfig.apiKey}
                  onChange={(e) => updateActiveAI({ apiKey: e.target.value })}
                  placeholder={activeMode === 'local' ? 'Optional' : 'sk-...'}
                  className={inputCls}
                />
              </label>
            </>
          )}

          <button type="button" onClick={() => void handleSaveAndTest()} className={`w-full ${primaryBtn}`}>
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Save & Test AI Connection</span>
          </button>
        </div>
      )}

      {/* EXECUTION LIMITS & APPROVALS */}
      {section === 'agent' && (
        <div className="space-y-2.5">
          <div className={subtleCard + ' space-y-2 text-xs'}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">Execution Mode & Windows Companion</span>
              <button
                type="button"
                onClick={() => void onRefreshCompanion?.(true)}
                className="text-[10px] underline"
              >
                Test Companion
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Primary Execution Engine</span>
              <select
                value={draft.agent.executionMode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agent: {
                      ...draft.agent,
                      executionMode:
                        e.target.value === 'dom_fallback' ? 'dom_fallback' : 'visual_computer_use',
                    },
                  })
                }
                className={inputCls}
              >
                <option value="visual_computer_use">
                  Visual Computer Use (Screen + OS Mouse/Keyboard)
                </option>
                <option value="dom_fallback">DOM Fallback Mode (Content Script Only)</option>
              </select>
            </label>

            <label className="flex items-center justify-between text-xs">
              <span>Adaptive Fast / Careful Visual Capture</span>
              <input
                type="checkbox"
                checked={draft.agent.visualFastMode}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agent: { ...draft.agent, visualFastMode: e.target.checked },
                  })
                }
              />
            </label>

            <label className="flex items-center justify-between text-xs">
              <span>Allow secondary DOM fallback when offline</span>
              <input
                type="checkbox"
                checked={draft.agent.allowDomFallback}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agent: { ...draft.agent, allowDomFallback: e.target.checked },
                  })
                }
              />
            </label>

            {companionStatus && (
              <div className="rounded border border-zinc-800/70 p-2 text-[10px] space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-medium">
                    Status: {companionStatus.state}{' '}
                    {companionStatus.version ? `(v${companionStatus.version})` : ''}
                  </span>
                  {companionStatus.extensionId && (
                    <span className="font-mono text-zinc-400">
                      ID: {companionStatus.extensionId.slice(0, 10)}...
                    </span>
                  )}
                </div>
                {companionStatus.lastError && (
                  <p className="text-zinc-400 break-words">{companionStatus.lastError}</p>
                )}
                {!companionStatus.connected && companionStatus.installCommand && (
                  <div className="space-y-1">
                    <code className="block rounded bg-black/40 p-1 font-mono break-all">
                      {companionStatus.installCommand}
                    </code>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(companionStatus.installCommand ?? '')
                          .then(() => {
                            setCopiedHostCmd(true);
                            setTimeout(() => setCopiedHostCmd(false), 2000);
                          });
                      }}
                      className="underline"
                    >
                      {copiedHostCmd ? 'Copied PowerShell Install Command' : 'Copy Install Command'}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Max Retries / Action</span>
              <input
                type="number"
                min={1}
                max={8}
                value={draft.agent.maxRetriesPerAction}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agent: {
                      ...draft.agent,
                      maxRetriesPerAction: Number.parseInt(e.target.value, 10) || 3,
                    },
                  })
                }
                className={inputCls}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Max Total Actions</span>
              <input
                type="number"
                min={5}
                max={150}
                value={draft.agent.maxTotalActions}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agent: {
                      ...draft.agent,
                      maxTotalActions: Number.parseInt(e.target.value, 10) || 35,
                    },
                  })
                }
                className={inputCls}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Max AI Requests</span>
              <input
                type="number"
                min={3}
                max={100}
                value={draft.agent.maxGeminiRequests}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agent: {
                      ...draft.agent,
                      maxGeminiRequests: Number.parseInt(e.target.value, 10) || 25,
                    },
                  })
                }
                className={inputCls}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-zinc-400">Loop Threshold</span>
              <input
                type="number"
                min={2}
                max={8}
                value={draft.agent.loopRepeatThreshold}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    agent: {
                      ...draft.agent,
                      loopRepeatThreshold: Number.parseInt(e.target.value, 10) || 3,
                    },
                  })
                }
                className={inputCls}
              />
            </label>
          </div>

          <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
            <span>Require approval before navigating</span>
            <input
              type="checkbox"
              checked={draft.agent.requireApprovalForNavigation}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  agent: { ...draft.agent, requireApprovalForNavigation: e.target.checked },
                })
              }
            />
          </label>

          <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
            <span>Require approval before inserting code</span>
            <input
              type="checkbox"
              checked={draft.agent.requireApprovalForCodeInsertion}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  agent: { ...draft.agent, requireApprovalForCodeInsertion: e.target.checked },
                })
              }
            />
          </label>

          <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
            <span>Require approval before form submission</span>
            <input
              type="checkbox"
              checked={draft.agent.requireApprovalForFormSubmit}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  agent: { ...draft.agent, requireApprovalForFormSubmit: e.target.checked },
                })
              }
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Default Programming Language</span>
            <select
              value={draft.general.defaultLanguage}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  general: {
                    ...draft.general,
                    defaultLanguage: e.target.value as SupportedLanguage,
                  },
                })
              }
              className={inputCls}
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  {lang}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Interface Theme</span>
            <select
              value={draft.general.theme}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  general: { ...draft.general, theme: e.target.value as 'dark' | 'light' },
                })
              }
              className={inputCls}
            >
              <option value="dark">Charcoal Dark (Default)</option>
              <option value="light">Alabaster Light</option>
            </select>
          </label>

          <button type="button" onClick={() => void onSaveSettings(draft, false)} className={`w-full ${primaryBtn}`}>
            Save Execution Settings
          </button>
        </div>
      )}

      {/* BROWSER SETTINGS */}
      {section === 'browser' && (
        <div className="space-y-3">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-zinc-300">Website Adapters</h3>
            <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
              <span>GUVI CodeKata Adapter (guvi.in)</span>
              <input
                type="checkbox"
                checked={draft.enabledAdapters.guvi}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    enabledAdapters: { ...draft.enabledAdapters, guvi: e.target.checked },
                  })
                }
              />
            </label>
            <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
              <span>Generic Coding & Page Adapter</span>
              <input
                type="checkbox"
                checked={draft.enabledAdapters.generic}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    enabledAdapters: { ...draft.enabledAdapters, generic: e.target.checked },
                  })
                }
              />
            </label>
            <button type="button" onClick={() => void onSaveSettings(draft, false)} className={`w-full ${primaryBtn}`}>
              Save Adapter Preferences
            </button>
          </div>

          <div className={subtleCard + ' space-y-2 text-xs'}>
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Shield className="h-3.5 w-3.5" />
                Site Permissions
              </span>
              {pageContext?.url && /^https?:\/\//.test(pageContext.url) && (
                <button
                  type="button"
                  onClick={() =>
                    void requestOriginPermission(pageContext.url).then(() => refreshPerms())
                  }
                  className={subtleBtn + ' py-0.5 px-2 text-[11px]'}
                >
                  Grant Active Site
                </button>
              )}
            </div>

            <div className="space-y-1 text-[11px] text-zinc-400">
              {permissionsInfo.origins.length === 0 ? (
                <p>Only default manifest host permissions active.</p>
              ) : (
                permissionsInfo.origins.map((origin) => (
                  <div key={origin} className="flex items-center justify-between">
                    <span className="font-mono truncate">{origin}</span>
                    {!origin.includes('guvi.in') &&
                      !origin.includes('gemini.google.com') &&
                      !origin.includes('127.0.0.1') &&
                      !origin.includes('localhost') && (
                        <button
                          type="button"
                          onClick={() => void revokeOriginPermission(origin).then(() => refreshPerms())}
                          className="underline hover:text-white"
                        >
                          Revoke
                        </button>
                      )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* PRIVACY & LOGGING SETTINGS */}
      {section === 'privacy' && (
        <div className="space-y-3">
          <div className={subtleCard + ' text-[11px] space-y-1'}>
            <div className="font-semibold">Cloud Gemini Data Sharing Disclosure</div>
            <p className="text-zinc-400">
              Prompts and approved minimal page observations sent through your Gemini browser tab
              are transmitted to Google under your active Google session. This extension never
              reads cookies, saved passwords, auth tokens, or unrelated tabs.
            </p>
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Page Context Sharing Policy</span>
            <select
              value={draft.ai.geminiWeb.sharingPolicy}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  ai: {
                    ...draft.ai,
                    geminiWeb: {
                      ...draft.ai.geminiWeb,
                      sharingPolicy: e.target.value as PrivacySharingPolicy,
                    },
                  },
                })
              }
              className={inputCls}
            >
              <option value="minimal">Minimal Context Only (Recommended)</option>
              <option value="ask_before_send">Ask & Preview Locally Before Sending</option>
              <option value="standard">Standard Task Summary</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-zinc-400">Max Context Characters Sent to Gemini</span>
            <input
              type="number"
              min={800}
              max={16000}
              step={200}
              value={draft.ai.geminiWeb.maxContextChars}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  ai: {
                    ...draft.ai,
                    geminiWeb: {
                      ...draft.ai.geminiWeb,
                      maxContextChars: Number.parseInt(e.target.value, 10) || 4500,
                    },
                  },
                })
              }
              className={inputCls}
            />
          </label>

          <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
            <span>Enable local activity logging</span>
            <input
              type="checkbox"
              checked={draft.agent.enableLocalLogging}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  agent: { ...draft.agent, enableLocalLogging: e.target.checked },
                })
              }
            />
          </label>

          <label className={`flex items-center justify-between text-xs ${subtleCard}`}>
            <span>Allow permitted visible tab screenshots</span>
            <input
              type="checkbox"
              checked={draft.agent.enableScreenshots}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  agent: { ...draft.agent, enableScreenshots: e.target.checked },
                })
              }
            />
          </label>

          <button type="button" onClick={() => void onSaveSettings(draft, false)} className={`w-full ${primaryBtn}`}>
            Save Privacy Settings
          </button>

          <div className={subtleCard + ' space-y-1.5 text-[11px]'}>
            <div className="flex items-center justify-between">
              <span className="font-semibold">Local Execution Logs ({localAgentLogs.length})</span>
              <button
                type="button"
                onClick={() => void clearLocalAgentLogs()}
                className="underline hover:text-white"
              >
                Clear Logs
              </button>
            </div>
            <div className="max-h-28 overflow-y-auto space-y-1 font-mono text-[10px] text-zinc-400">
              {localAgentLogs.slice(-10).map((l) => (
                <div key={l.id} className="truncate">
                  [{l.phase}] {l.title}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* STORAGE SETTINGS */}
      {section === 'storage' && (
        <div className="space-y-3">
          <div className={subtleCard + ' text-xs space-y-1'}>
            <div className="flex justify-between">
              <span className="text-zinc-400">Stored Conversations</span>
              <span className="font-mono">{sessions.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Recent Problems</span>
              <span className="font-mono">{recentProblemCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-zinc-400">Local Agent Logs</span>
              <span className="font-mono">{localAgentLogs.length}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                triggerDownload('browser-automation-history.json', exportSessionsToJson(sessions))
              }
              className={subtleBtn}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </button>

            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  'browser-automation-history.md',
                  exportSessionsToMarkdown(sessions),
                  'text/markdown'
                )
              }
              className={subtleBtn}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export MD</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              void exportSettingsJson().then((json) =>
                triggerDownload('browser-automation-settings-redacted.json', json)
              )
            }
            className={`w-full ${subtleBtn}`}
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Settings (API Keys Redacted)</span>
          </button>

          <div className={subtleCard + ' space-y-1.5'}>
            <span className="text-[11px] font-semibold">Import Settings JSON</span>
            <textarea
              rows={3}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder="Paste exported settings JSON..."
              className={inputCls}
            />
            <button
              type="button"
              disabled={!importText.trim()}
              onClick={() => void handleImportSettings()}
              className={subtleBtn + ' py-1'}
            >
              <Upload className="h-3 w-3" />
              <span>Import Settings</span>
            </button>
          </div>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className={`w-full ${subtleBtn}`}
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear Conversation & Problem History</span>
            </button>
          ) : (
            <div className={subtleCard + ' space-y-2 text-xs'}>
              <p>Delete all stored conversations and recent problems?</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className={`flex-1 ${subtleBtn} py-1`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    void onClearHistory();
                  }}
                  className={`flex-1 ${primaryBtn} py-1`}
                >
                  Confirm Clear
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
