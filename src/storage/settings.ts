import {
  CLOUD_PROVIDER_PRESETS,
  DEFAULT_AGENT_EXECUTION_SETTINGS,
  DEFAULT_GEMINI_WEB_CONFIG,
  DEFAULT_LOCAL_ENDPOINT,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
} from '@/shared/constants';
import { CodePilotError } from '@/shared/errors';
import type { AIProviderMode, ExtensionSettings, PrivacySharingPolicy } from '@/shared/types';
import { isValidHttpUrl, normalizeLanguage } from '@/shared/validators';

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

function sanitizeAIMode(rawMode: unknown): AIProviderMode {
  if (rawMode === 'local' || rawMode === 'cloud' || rawMode === 'gemini_web') {
    return rawMode;
  }
  return DEFAULT_SETTINGS.ai.mode;
}

function sanitizeSharingPolicy(rawPolicy: unknown): PrivacySharingPolicy {
  if (rawPolicy === 'minimal' || rawPolicy === 'ask_before_send' || rawPolicy === 'standard') {
    return rawPolicy;
  }
  return DEFAULT_GEMINI_WEB_CONFIG.sharingPolicy;
}

export function sanitizeSettings(raw: unknown): ExtensionSettings {
  const input = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<ExtensionSettings>;
  const rawAi = (typeof input.ai === 'object' && input.ai !== null ? input.ai : {}) as Partial<ExtensionSettings['ai']>;
  const rawGeminiWeb = (
    typeof rawAi.geminiWeb === 'object' && rawAi.geminiWeb !== null ? rawAi.geminiWeb : {}
  ) as Partial<ExtensionSettings['ai']['geminiWeb']>;
  const rawLocal = (typeof rawAi.local === 'object' && rawAi.local !== null ? rawAi.local : {}) as Partial<
    ExtensionSettings['ai']['local']
  >;
  const rawCloud = (typeof rawAi.cloud === 'object' && rawAi.cloud !== null ? rawAi.cloud : {}) as Partial<
    ExtensionSettings['ai']['cloud']
  >;
  const rawGeneral = (typeof input.general === 'object' && input.general !== null ? input.general : {}) as Partial<
    ExtensionSettings['general']
  >;
  const rawAgent = (
    typeof input.agent === 'object' && input.agent !== null ? input.agent : {}
  ) as Partial<ExtensionSettings['agent']>;
  const rawAdapters = (
    typeof input.enabledAdapters === 'object' && input.enabledAdapters !== null ? input.enabledAdapters : {}
  ) as Partial<ExtensionSettings['enabledAdapters']>;

  const preset =
    rawCloud.preset && rawCloud.preset in CLOUD_PROVIDER_PRESETS
      ? rawCloud.preset
      : DEFAULT_SETTINGS.ai.cloud.preset;

  const localEndpoint =
    typeof rawLocal.endpoint === 'string' && isValidHttpUrl(rawLocal.endpoint.trim())
      ? rawLocal.endpoint.trim().replace(/\/+$/, '')
      : DEFAULT_LOCAL_ENDPOINT;

  const cloudEndpoint =
    typeof rawCloud.endpoint === 'string' && (rawCloud.endpoint.trim() === '' || isValidHttpUrl(rawCloud.endpoint.trim()))
      ? rawCloud.endpoint.trim().replace(/\/+$/, '')
      : CLOUD_PROVIDER_PRESETS[preset].endpoint;

  return {
    ai: {
      mode: sanitizeAIMode(rawAi.mode),
      geminiWeb: {
        preferredTabId:
          typeof rawGeminiWeb.preferredTabId === 'number' && Number.isInteger(rawGeminiWeb.preferredTabId)
            ? rawGeminiWeb.preferredTabId
            : null,
        autoOpenTab:
          typeof rawGeminiWeb.autoOpenTab === 'boolean'
            ? rawGeminiWeb.autoOpenTab
            : DEFAULT_GEMINI_WEB_CONFIG.autoOpenTab,
        startFreshChatPerTask:
          typeof rawGeminiWeb.startFreshChatPerTask === 'boolean'
            ? rawGeminiWeb.startFreshChatPerTask
            : DEFAULT_GEMINI_WEB_CONFIG.startFreshChatPerTask,
        responseTimeoutMs: Math.round(
          clampNumber(
            rawGeminiWeb.responseTimeoutMs,
            10000,
            300000,
            DEFAULT_GEMINI_WEB_CONFIG.responseTimeoutMs
          )
        ),
        sharingPolicy: sanitizeSharingPolicy(rawGeminiWeb.sharingPolicy),
        maxContextChars: Math.round(
          clampNumber(
            rawGeminiWeb.maxContextChars,
            800,
            16000,
            DEFAULT_GEMINI_WEB_CONFIG.maxContextChars
          )
        ),
      },
      local: {
        endpoint: localEndpoint,
        model: typeof rawLocal.model === 'string' ? rawLocal.model.trim() : DEFAULT_SETTINGS.ai.local.model,
        apiKey: typeof rawLocal.apiKey === 'string' ? rawLocal.apiKey : '',
        temperature: clampNumber(rawLocal.temperature, 0, 2, DEFAULT_SETTINGS.ai.local.temperature),
        maxTokens: Math.round(clampNumber(rawLocal.maxTokens, 64, 32768, DEFAULT_SETTINGS.ai.local.maxTokens)),
        timeoutMs: Math.round(clampNumber(rawLocal.timeoutMs, 2000, 300000, DEFAULT_SETTINGS.ai.local.timeoutMs)),
      },
      cloud: {
        preset,
        endpoint: cloudEndpoint,
        model: typeof rawCloud.model === 'string' ? rawCloud.model.trim() : CLOUD_PROVIDER_PRESETS[preset].defaultModel,
        apiKey: typeof rawCloud.apiKey === 'string' ? rawCloud.apiKey : '',
        temperature: clampNumber(rawCloud.temperature, 0, 2, DEFAULT_SETTINGS.ai.cloud.temperature),
        maxTokens: Math.round(clampNumber(rawCloud.maxTokens, 64, 32768, DEFAULT_SETTINGS.ai.cloud.maxTokens)),
        timeoutMs: Math.round(clampNumber(rawCloud.timeoutMs, 2000, 300000, DEFAULT_SETTINGS.ai.cloud.timeoutMs)),
      },
    },
    general: {
      theme: rawGeneral.theme === 'light' ? 'light' : 'dark',
      defaultLanguage: normalizeLanguage(rawGeneral.defaultLanguage) ?? DEFAULT_SETTINGS.general.defaultLanguage,
      streamResponses:
        typeof rawGeneral.streamResponses === 'boolean'
          ? rawGeneral.streamResponses
          : DEFAULT_SETTINGS.general.streamResponses,
      includeEdgeCasesInExplanation:
        typeof rawGeneral.includeEdgeCasesInExplanation === 'boolean'
          ? rawGeneral.includeEdgeCasesInExplanation
          : DEFAULT_SETTINGS.general.includeEdgeCasesInExplanation,
      autoDetectOnNavigation:
        typeof rawGeneral.autoDetectOnNavigation === 'boolean'
          ? rawGeneral.autoDetectOnNavigation
          : DEFAULT_SETTINGS.general.autoDetectOnNavigation,
    },
    agent: {
      executionMode:
        rawAgent.executionMode === 'dom_fallback' || rawAgent.executionMode === 'visual_computer_use'
          ? rawAgent.executionMode
          : DEFAULT_AGENT_EXECUTION_SETTINGS.executionMode,
      visualFastMode:
        typeof rawAgent.visualFastMode === 'boolean'
          ? rawAgent.visualFastMode
          : DEFAULT_AGENT_EXECUTION_SETTINGS.visualFastMode,
      allowDomFallback:
        typeof rawAgent.allowDomFallback === 'boolean'
          ? rawAgent.allowDomFallback
          : DEFAULT_AGENT_EXECUTION_SETTINGS.allowDomFallback,
      maxRetriesPerAction: Math.round(
        clampNumber(
          rawAgent.maxRetriesPerAction,
          1,
          8,
          DEFAULT_AGENT_EXECUTION_SETTINGS.maxRetriesPerAction
        )
      ),
      maxTaskDurationMs: Math.round(
        clampNumber(
          rawAgent.maxTaskDurationMs,
          30000,
          3600000,
          DEFAULT_AGENT_EXECUTION_SETTINGS.maxTaskDurationMs
        )
      ),
      maxTotalActions: Math.round(
        clampNumber(rawAgent.maxTotalActions, 5, 150, DEFAULT_AGENT_EXECUTION_SETTINGS.maxTotalActions)
      ),
      maxGeminiRequests: Math.round(
        clampNumber(rawAgent.maxGeminiRequests, 3, 100, DEFAULT_AGENT_EXECUTION_SETTINGS.maxGeminiRequests)
      ),
      loopDetectionWindow: Math.round(
        clampNumber(
          rawAgent.loopDetectionWindow,
          4,
          20,
          DEFAULT_AGENT_EXECUTION_SETTINGS.loopDetectionWindow
        )
      ),
      loopRepeatThreshold: Math.round(
        clampNumber(
          rawAgent.loopRepeatThreshold,
          2,
          8,
          DEFAULT_AGENT_EXECUTION_SETTINGS.loopRepeatThreshold
        )
      ),
      requireApprovalForNavigation:
        typeof rawAgent.requireApprovalForNavigation === 'boolean'
          ? rawAgent.requireApprovalForNavigation
          : DEFAULT_AGENT_EXECUTION_SETTINGS.requireApprovalForNavigation,
      requireApprovalForCodeInsertion:
        typeof rawAgent.requireApprovalForCodeInsertion === 'boolean'
          ? rawAgent.requireApprovalForCodeInsertion
          : DEFAULT_AGENT_EXECUTION_SETTINGS.requireApprovalForCodeInsertion,
      requireApprovalForFormSubmit:
        typeof rawAgent.requireApprovalForFormSubmit === 'boolean'
          ? rawAgent.requireApprovalForFormSubmit
          : DEFAULT_AGENT_EXECUTION_SETTINGS.requireApprovalForFormSubmit,
      enableScreenshots:
        typeof rawAgent.enableScreenshots === 'boolean'
          ? rawAgent.enableScreenshots
          : DEFAULT_AGENT_EXECUTION_SETTINGS.enableScreenshots,
      enableLocalLogging:
        typeof rawAgent.enableLocalLogging === 'boolean'
          ? rawAgent.enableLocalLogging
          : DEFAULT_AGENT_EXECUTION_SETTINGS.enableLocalLogging,
    },
    enabledAdapters: {
      guvi: typeof rawAdapters.guvi === 'boolean' ? rawAdapters.guvi : true,
      generic: typeof rawAdapters.generic === 'boolean' ? rawAdapters.generic : true,
    },
  };
}

export async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const result = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    return sanitizeSettings(result[STORAGE_KEYS.SETTINGS]);
  } catch (err) {
    throw new CodePilotError('STORAGE', 'SETTINGS_LOAD_FAILED', 'Failed to load settings from browser storage.', {
      details: err instanceof Error ? err.message : String(err),
      cause: err,
    });
  }
}

export async function saveSettings(settings: ExtensionSettings): Promise<ExtensionSettings> {
  const sanitized = sanitizeSettings(settings);
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: sanitized });
    return sanitized;
  } catch (err) {
    throw new CodePilotError('STORAGE', 'SETTINGS_SAVE_FAILED', 'Failed to save settings to browser storage.', {
      details: err instanceof Error ? err.message : String(err),
      cause: err,
    });
  }
}

export async function updateSettings(
  updater: (current: ExtensionSettings) => ExtensionSettings
): Promise<ExtensionSettings> {
  const current = await loadSettings();
  const next = updater(current);
  return saveSettings(next);
}

export function redactSettingsForExport(settings: ExtensionSettings): ExtensionSettings {
  return {
    ...settings,
    ai: {
      ...settings.ai,
      local: {
        ...settings.ai.local,
        apiKey: settings.ai.local.apiKey ? '[REDACTED]' : '',
      },
      cloud: {
        ...settings.ai.cloud,
        apiKey: settings.ai.cloud.apiKey ? '[REDACTED]' : '',
      },
    },
  };
}

export async function exportSettingsJson(): Promise<string> {
  const settings = await loadSettings();
  return JSON.stringify(redactSettingsForExport(settings), null, 2);
}

export async function importSettingsJson(json: string): Promise<ExtensionSettings> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new CodePilotError('VALIDATION', 'INVALID_SETTINGS_JSON', 'Settings JSON could not be parsed.', {
      cause: err,
    });
  }
  const current = await loadSettings();
  const sanitized = sanitizeSettings(parsed);
  if (sanitized.ai.local.apiKey === '[REDACTED]') {
    sanitized.ai.local.apiKey = current.ai.local.apiKey;
  }
  if (sanitized.ai.cloud.apiKey === '[REDACTED]') {
    sanitized.ai.cloud.apiKey = current.ai.cloud.apiKey;
  }
  return saveSettings(sanitized);
}
