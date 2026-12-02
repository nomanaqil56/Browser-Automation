import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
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
  CloudProviderPreset,
  ConnectionStatusInfo,
  ConversationSession,
  ExtensionSettings,
  PageContextSnapshot,
  SupportedLanguage,
} from '@/shared/types';
import { exportSessionsToJson, exportSessionsToMarkdown } from '@/storage/history';
import { exportSettingsJson, importSettingsJson } from '@/storage/settings';

interface SettingsPageProps {
  settings: ExtensionSettings;
  connectionStatus: ConnectionStatusInfo;
  pageContext: PageContextSnapshot | null;
  sessions: ConversationSession[];
  recentProblemCount: number;
  onSaveSettings: (next: ExtensionSettings, retestAi?: boolean) => Promise<ExtensionSettings>;
  onDiscoverModels: () => Promise<unknown>;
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
  pageContext,
  sessions,
  recentProblemCount,
  onSaveSettings,
  onDiscoverModels,
  onClearHistory,
  theme,
}: SettingsPageProps) {
  const [section, setSection] = useState<'ai' | 'general' | 'browser' | 'storage'>('ai');
  const [draft, setDraft] = useState<ExtensionSettings>(settings);
  const [discovering, setDiscovering] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [importText, setImportText] = useState('');
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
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

  const inputCls = `w-full rounded-md border px-2.5 py-1.5 text-xs outline-none ${
    isDark
      ? 'border-slate-700 bg-slate-950 text-slate-100 focus:border-sky-500'
      : 'border-slate-300 bg-white text-slate-900 focus:border-sky-500'
  }`;

  const activeMode = draft.ai.mode;
  const activeConfig = activeMode === 'cloud' ? draft.ai.cloud : draft.ai.local;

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
    { id: 'general', label: 'General' },
    { id: 'browser', label: 'Browser' },
    { id: 'storage', label: 'Storage' },
  ];

  return (
    <div className="p-3 space-y-3">
      {/* Sub-navigation */}
      <div className="grid grid-cols-4 gap-1 rounded-lg border border-slate-800 p-1 bg-slate-900/50">
        {subTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`rounded-md py-1 text-xs font-medium transition-colors ${
              section === t.id
                ? 'bg-sky-600 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {settingsMsg && (
        <div className="rounded-md border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] text-sky-300">
          {settingsMsg}
        </div>
      )}

      {/* AI SETTINGS */}
      {section === 'ai' && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDraft({ ...draft, ai: { ...draft.ai, mode: 'local' } })}
              className={`rounded-lg border py-2 text-xs font-medium ${
                activeMode === 'local'
                  ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                  : 'border-slate-700 text-slate-400'
              }`}
            >
              Local AI (LM Studio)
            </button>
            <button
              type="button"
              onClick={() => setDraft({ ...draft, ai: { ...draft.ai, mode: 'cloud' } })}
              className={`rounded-lg border py-2 text-xs font-medium ${
                activeMode === 'cloud'
                  ? 'border-sky-500 bg-sky-500/15 text-sky-300'
                  : 'border-slate-700 text-slate-400'
              }`}
            >
              Cloud AI Provider
            </button>
          </div>

          {activeMode === 'cloud' && (
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">Cloud Provider</span>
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
            <span className="text-[11px] text-slate-400">OpenAI-Compatible Base Endpoint</span>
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
              <span className="text-[11px] text-slate-400">Model</span>
              <button
                type="button"
                disabled={discovering}
                onClick={() => void handleDiscover()}
                className="inline-flex items-center gap-1 text-[11px] text-sky-400 hover:underline disabled:opacity-50"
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
              placeholder="e.g. qwen2.5-coder-7b-instruct"
              className={inputCls}
            />
          </div>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">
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

          <div className="grid grid-cols-3 gap-2">
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">Temp</span>
              <input
                type="number"
                step="0.1"
                min="0"
                max="2"
                value={activeConfig.temperature}
                onChange={(e) =>
                  updateActiveAI({ temperature: Number.parseFloat(e.target.value) || 0 })
                }
                className={inputCls}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">Max Tokens</span>
              <input
                type="number"
                step="128"
                min="64"
                max="32768"
                value={activeConfig.maxTokens}
                onChange={(e) =>
                  updateActiveAI({ maxTokens: Number.parseInt(e.target.value, 10) || 2048 })
                }
                className={inputCls}
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[11px] text-slate-400">Timeout (ms)</span>
              <input
                type="number"
                step="1000"
                min="2000"
                max="300000"
                value={activeConfig.timeoutMs}
                onChange={(e) =>
                  updateActiveAI({ timeoutMs: Number.parseInt(e.target.value, 10) || 60000 })
                }
                className={inputCls}
              />
            </label>
          </div>

          <div
            className={`rounded-md border p-2.5 text-[11px] ${
              connectionStatus.state === 'connected'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : 'border-slate-800 bg-slate-900/60 text-slate-300'
            }`}
          >
            <div className="font-semibold">Status: {connectionStatus.state}</div>
            {connectionStatus.errorMessage && (
              <p className="mt-0.5 text-rose-300">{connectionStatus.errorMessage}</p>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleSaveAndTest()}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            <span>Save & Test AI Connection</span>
          </button>
        </div>
      )}

      {/* GENERAL SETTINGS */}
      {section === 'general' && (
        <div className="space-y-3">
          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">Interface Theme</span>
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
              <option value="dark">Dark (Default)</option>
              <option value="light">Light</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] text-slate-400">Default Programming Language</span>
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

          <label className="flex items-center justify-between rounded-lg border border-slate-800 p-2.5 text-xs">
            <span>Stream AI responses token-by-token</span>
            <input
              type="checkbox"
              checked={draft.general.streamResponses}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  general: { ...draft.general, streamResponses: e.target.checked },
                })
              }
            />
          </label>

          <label className="flex items-center justify-between rounded-lg border border-slate-800 p-2.5 text-xs">
            <span>Include edge cases in code explanations</span>
            <input
              type="checkbox"
              checked={draft.general.includeEdgeCasesInExplanation}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  general: {
                    ...draft.general,
                    includeEdgeCasesInExplanation: e.target.checked,
                  },
                })
              }
            />
          </label>

          <label className="flex items-center justify-between rounded-lg border border-slate-800 p-2.5 text-xs">
            <span>Auto-detect problem on navigation</span>
            <input
              type="checkbox"
              checked={draft.general.autoDetectOnNavigation}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  general: { ...draft.general, autoDetectOnNavigation: e.target.checked },
                })
              }
            />
          </label>

          <button
            type="button"
            onClick={() => void onSaveSettings(draft, false)}
            className="w-full rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500"
          >
            Save General Settings
          </button>
        </div>
      )}

      {/* BROWSER SETTINGS */}
      {section === 'browser' && (
        <div className="space-y-3">
          <div className="space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">Website Adapters</h3>
            <label className="flex items-center justify-between rounded-lg border border-slate-800 p-2.5 text-xs">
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
            <label className="flex items-center justify-between rounded-lg border border-slate-800 p-2.5 text-xs">
              <span>Generic Coding Page Adapter</span>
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
            <button
              type="button"
              onClick={() => void onSaveSettings(draft, false)}
              className="w-full rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500"
            >
              Save Adapter Preferences
            </button>
          </div>

          <div className="rounded-lg border border-slate-800 p-2.5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold">Editor Integration Status</span>
              <span className="text-[11px] text-slate-400">
                {pageContext?.editor?.detected ? pageContext.editor.kind : 'None on active tab'}
              </span>
            </div>
            {pageContext?.editor?.selectorUsed && (
              <p className="font-mono text-[11px] text-slate-400">
                Selector: {pageContext.editor.selectorUsed}
              </p>
            )}
          </div>

          <div className="rounded-lg border border-slate-800 p-2.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Shield className="h-3.5 w-3.5 text-sky-400" />
                Site Permissions
              </span>
              {pageContext?.url && /^https?:\/\//.test(pageContext.url) && (
                <button
                  type="button"
                  onClick={() =>
                    void requestOriginPermission(pageContext.url).then(() => refreshPerms())
                  }
                  className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[11px] text-sky-300 hover:bg-sky-500/25"
                >
                  Grant Active Site
                </button>
              )}
            </div>

            <div className="space-y-1 text-[11px] text-slate-400">
              {permissionsInfo.origins.length === 0 ? (
                <p>Only default manifest host permissions active.</p>
              ) : (
                permissionsInfo.origins.map((origin) => (
                  <div key={origin} className="flex items-center justify-between">
                    <span className="font-mono truncate">{origin}</span>
                    {!origin.includes('guvi.in') &&
                      !origin.includes('127.0.0.1') &&
                      !origin.includes('localhost') && (
                        <button
                          type="button"
                          onClick={() => void revokeOriginPermission(origin).then(() => refreshPerms())}
                          className="text-rose-400 hover:underline"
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

      {/* STORAGE SETTINGS */}
      {section === 'storage' && (
        <div className="space-y-3">
          <div className="rounded-lg border border-slate-800 p-2.5 text-xs space-y-1">
            <div className="flex justify-between">
              <span className="text-slate-400">Stored Conversations</span>
              <span className="font-mono">{sessions.length}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Recent Problems</span>
              <span className="font-mono">{recentProblemCount}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                triggerDownload('codepilot-history.json', exportSessionsToJson(sessions))
              }
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 px-2.5 py-2 text-xs hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export JSON</span>
            </button>

            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  'codepilot-history.md',
                  exportSessionsToMarkdown(sessions),
                  'text/markdown'
                )
              }
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 px-2.5 py-2 text-xs hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export MD</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() =>
              void exportSettingsJson().then((json) =>
                triggerDownload('codepilot-settings-redacted.json', json)
              )
            }
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 px-3 py-2 text-xs hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export Settings (API Keys Redacted)</span>
          </button>

          <div className="space-y-1.5 rounded-lg border border-slate-800 p-2.5">
            <span className="text-[11px] font-semibold text-slate-300">Import Settings JSON</span>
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
              className="inline-flex items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-xs hover:bg-slate-800 disabled:opacity-50"
            >
              <Upload className="h-3 w-3" />
              <span>Import Settings</span>
            </button>
          </div>

          {!confirmClear ? (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear Conversation & Problem History</span>
            </button>
          ) : (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 space-y-2 text-xs">
              <p className="text-rose-200">Delete all stored conversations and recent problems?</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="flex-1 rounded border border-slate-700 py-1 hover:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmClear(false);
                    void onClearHistory();
                  }}
                  className="flex-1 rounded bg-rose-600 py-1 font-medium text-white hover:bg-rose-500"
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
