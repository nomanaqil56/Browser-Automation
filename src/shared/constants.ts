import type {
  AgentExecutionSettings,
  CloudProviderPreset,
  ExtensionSettings,
  GeminiWebConfig,
  SupportedLanguage,
} from './types';

export const APP_NAME = 'Browser-Automation';
export const APP_SUBTITLE = 'Autonomous Browser Agent';
export const APP_VERSION = '3.0.0';

export const SUPPORTED_LANGUAGES: readonly SupportedLanguage[] = [
  'C',
  'C++',
  'Java',
  'Python',
  'JavaScript',
] as const;

export const GEMINI_APP_URL = 'https://gemini.google.com/app';
export const GEMINI_HOST_PATTERNS = ['gemini.google.com'] as const;

export const DEFAULT_LOCAL_ENDPOINT = 'http://127.0.0.1:1234/v1';

export const DEFAULT_GEMINI_WEB_CONFIG: GeminiWebConfig = {
  preferredTabId: null,
  autoOpenTab: true,
  startFreshChatPerTask: false,
  responseTimeoutMs: 90000,
  sharingPolicy: 'minimal',
  maxContextChars: 4500,
};

export const NATIVE_HOST_NAME = 'com.browserautomation.companion';

export const DEFAULT_AGENT_EXECUTION_SETTINGS: AgentExecutionSettings = {
  executionMode: 'visual_computer_use',
  visualFastMode: true,
  allowDomFallback: true,
  maxRetriesPerAction: 3,
  maxTaskDurationMs: 600000,
  maxTotalActions: 35,
  maxGeminiRequests: 25,
  loopDetectionWindow: 8,
  loopRepeatThreshold: 3,
  requireApprovalForNavigation: false,
  requireApprovalForCodeInsertion: true,
  requireApprovalForFormSubmit: true,
  enableScreenshots: false,
  enableLocalLogging: true,
};

export const CLOUD_PROVIDER_PRESETS: Record<
  CloudProviderPreset,
  { label: string; endpoint: string; defaultModel: string; notes: string }
> = {
  google_gemini: {
    label: 'Google Gemini API',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    notes: 'Multimodal Gemini API (supports screenshots + vision computer use via OpenAI-compatible endpoint).',
  },
  openai: {
    label: 'OpenAI',
    endpoint: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    notes: 'Requires an OpenAI API key. Supports Vision models (gpt-4o, gpt-4o-mini).',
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
    mode: 'gemini_web',
    geminiWeb: { ...DEFAULT_GEMINI_WEB_CONFIG },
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
  agent: { ...DEFAULT_AGENT_EXECUTION_SETTINGS },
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
  AGENT_MD: 'browser_automation_agent_md_v1',
  AGENT_EXECUTION_STATE: 'browser_automation_execution_state_v1',
  AGENT_EXECUTION_HISTORY: 'browser_automation_execution_history_v1',
  AGENT_LOGS: 'browser_automation_logs_v1',
} as const;

export const MAX_STORED_SESSIONS = 40;
export const MAX_RECENT_PROBLEMS = 30;
export const MAX_MESSAGES_PER_SESSION = 100;
export const MAX_AGENT_ACTIVITY_LOGS = 200;
export const MAX_STORED_AGENT_RUNS = 20;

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
