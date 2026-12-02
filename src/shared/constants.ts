import type { CloudProviderPreset, ExtensionSettings, SupportedLanguage } from './types';

export const APP_NAME = 'CodePilot AI';
export const APP_VERSION = '1.0.0';

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = [
  'C',
  'C++',
  'Java',
  'Python',
  'JavaScript',
] as const;

export const DEFAULT_LOCAL_ENDPOINT = 'http://127.0.0.1:1234/v1';

export const CLOUD_PROVIDER_PRESETS: Record<
  CloudProviderPreset,
  { label: string; endpoint: string; defaultModel: string; notes: string }
> = {
  openai: {
    label: 'OpenAI',
    endpoint: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    notes: 'Requires an OpenAI API key.',
  },
  openrouter: {
    label: 'OpenRouter',
    endpoint: 'https://openrouter.ai/api/v1',
    defaultModel: 'qwen/qwen-2.5-coder-32b-instruct',
    notes: 'OpenAI-compatible unified gateway across cloud models.',
  },
  groq: {
    label: 'Groq',
    endpoint: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    notes: 'Fast OpenAI-compatible inference API.',
  },
  together: {
    label: 'Together AI',
    endpoint: 'https://api.together.xyz/v1',
    defaultModel: 'Qwen/Qwen2.5-Coder-32B-Instruct',
    notes: 'OpenAI-compatible cloud hosting for open models.',
  },
  custom: {
    label: 'Custom OpenAI-Compatible',
    endpoint: '',
    defaultModel: '',
    notes: 'Provide any OpenAI-compatible base URL ending in /v1.',
  },
};

export const DEFAULT_SETTINGS: ExtensionSettings = {
  ai: {
    mode: 'local',
    local: {
      endpoint: DEFAULT_LOCAL_ENDPOINT,
      model: '',
      apiKey: '',
      temperature: 0.2,
      maxTokens: 2048,
      timeoutMs: 60000,
    },
    cloud: {
      preset: 'openai',
      endpoint: CLOUD_PROVIDER_PRESETS.openai.endpoint,
      model: CLOUD_PROVIDER_PRESETS.openai.defaultModel,
      apiKey: '',
      temperature: 0.2,
      maxTokens: 2048,
      timeoutMs: 60000,
    },
  },
  general: {
    theme: 'dark',
    defaultLanguage: 'Python',
    streamResponses: true,
    includeEdgeCasesInExplanation: true,
    autoDetectOnNavigation: true,
  },
  enabledAdapters: {
    guvi: true,
    generic: true,
  },
};

export const STORAGE_KEYS = {
  SETTINGS: 'codepilot_settings_v1',
  SESSIONS: 'codepilot_sessions_v1',
  ACTIVE_SESSION_ID: 'codepilot_active_session_id_v1',
  RECENT_PROBLEMS: 'codepilot_recent_problems_v1',
  PAGE_CONTEXT_BY_TAB: 'codepilot_page_context_by_tab_v1',
  CONNECTION_STATUS: 'codepilot_connection_status_v1',
} as const;

export const MAX_STORED_SESSIONS = 40;
export const MAX_RECENT_PROBLEMS = 30;
export const MAX_MESSAGES_PER_SESSION = 100;

export const GUVI_HOST_PATTERNS = [
  'guvi.in',
  'www.guvi.in',
] as const;

export const LANGUAGE_ALIASES: Record<string, SupportedLanguage> = {
  c: 'C',
  'gcc': 'C',
  'c (gcc)': 'C',
  'gnu c': 'C',
  'c++': 'C++',
  cpp: 'C++',
  'g++': 'C++',
  'c++14': 'C++',
  'c++17': 'C++',
  'c++20': 'C++',
  java: 'Java',
  'java 8': 'Java',
  'java 11': 'Java',
  'java 17': 'Java',
  python: 'Python',
  python3: 'Python',
  'python 3': 'Python',
  py: 'Python',
  javascript: 'JavaScript',
  js: 'JavaScript',
  nodejs: 'JavaScript',
  'node.js': 'JavaScript',
  ecmascript: 'JavaScript',
};
