import { CLOUD_PROVIDER_PRESETS, DEFAULT_LOCAL_ENDPOINT, DEFAULT_SETTINGS, STORAGE_KEYS } from '@/shared/constants';
import { CodePilotError } from '@/shared/errors';
import type { ExtensionSettings } from '@/shared/types';
import { isValidHttpUrl, normalizeLanguage } from '@/shared/validators';

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || Number.isNaN(value) || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, value));
}

export function sanitizeSettings(raw: unknown): ExtensionSettings {
  const input = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<ExtensionSettings>;
  const rawAi = (typeof input.ai === 'object' && input.ai !== null ? input.ai : {}) as Partial<ExtensionSettings['ai']>;
  const rawLocal = (typeof rawAi.local === 'object' && rawAi.local !== null ? rawAi.local : {}) as Partial<
    ExtensionSettings['ai']['local']
  >;
  const rawCloud = (typeof rawAi.cloud === 'object' && rawAi.cloud !== null ? rawAi.cloud : {}) as Partial<
    ExtensionSettings['ai']['cloud']
  >;
  const rawGeneral = (typeof input.general === 'object' && input.general !== null ? input.general : {}) as Partial<
    ExtensionSettings['general']
  >;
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
      mode: rawAi.mode === 'cloud' ? 'cloud' : 'local',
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
