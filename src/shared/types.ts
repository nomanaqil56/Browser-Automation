export type SupportedLanguage = 'C' | 'C++' | 'Java' | 'Python' | 'JavaScript';

export type AIProviderMode = 'local' | 'cloud';

export type CloudProviderPreset =
  | 'openai'
  | 'openrouter'
  | 'groq'
  | 'together'
  | 'custom';

export type ConnectionState =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'auth_failed'
  | 'model_unavailable'
  | 'request_failed';

export type EditorKind = 'monaco' | 'codemirror5' | 'codemirror6' | 'ace' | 'textarea' | 'unknown';

export type ExecutionStatusKind =
  | 'idle'
  | 'compile_success'
  | 'compile_error'
  | 'runtime_error'
  | 'test_failure'
  | 'test_success'
  | 'unknown';

export interface ProblemExample {
  input: string;
  output: string;
  explanation?: string;
}

export interface ExtractedProblem {
  id: string;
  sourceUrl: string;
  platform: string;
  title: string;
  statement: string;
  inputFormat: string;
  outputFormat: string;
  constraints: string[];
  examples: ProblemExample[];
  sampleTestCases: ProblemExample[];
  detectedLanguage: SupportedLanguage | null;
  difficulty?: string;
  tags?: string[];
  extractedAt: number;
  extractionWarnings: string[];
}

export interface EditorDetectionResult {
  detected: boolean;
  kind: EditorKind;
  isReadOnly: boolean;
  supportsDirectInsertion: boolean;
  reason?: string;
  selectorUsed?: string;
}

export interface ExecutionOutputResult {
  status: ExecutionStatusKind;
  compilerOutput: string;
  runtimeOutput: string;
  expectedOutput?: string;
  actualOutput?: string;
  passedCount?: number;
  totalCount?: number;
  rawText: string;
  detectedAt: number;
}

export interface SolutionResponse {
  language: SupportedLanguage;
  approach: string;
  code: string;
  timeComplexity: string;
  spaceComplexity: string;
  edgeCases: string[];
  notes: string[];
  recoveredFromPartial?: boolean;
}

export interface ExplanationResponse {
  summary: string;
  algorithmWalkthrough: string[];
  importantVariables: Array<{ name: string; purpose: string }>;
  functions: Array<{ name: string; purpose: string }>;
  timeComplexity: string;
  spaceComplexity: string;
}

export interface DebugResponse {
  errorType:
    | 'syntax'
    | 'type'
    | 'logic'
    | 'input_handling'
    | 'boundary'
    | 'performance'
    | 'unknown';
  errorExplanation: string;
  rootCause: string;
  correctedCode: string;
  changesExplanation: string[];
}

export interface AIModelInfo {
  id: string;
  object?: string;
  ownedBy?: string;
}

export interface AIUsageInfo {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface LocalProviderConfig {
  endpoint: string;
  model: string;
  apiKey: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

export interface CloudProviderConfig {
  preset: CloudProviderPreset;
  endpoint: string;
  model: string;
  apiKey: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
}

export interface GeneralSettings {
  theme: 'dark' | 'light';
  defaultLanguage: SupportedLanguage;
  streamResponses: boolean;
  includeEdgeCasesInExplanation: boolean;
  autoDetectOnNavigation: boolean;
}

export interface AISettings {
  mode: AIProviderMode;
  local: LocalProviderConfig;
  cloud: CloudProviderConfig;
}

export interface ExtensionSettings {
  ai: AISettings;
  general: GeneralSettings;
  enabledAdapters: {
    guvi: boolean;
    generic: boolean;
  };
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  actionType?: 'chat' | 'solve' | 'explain' | 'debug';
  structuredSolution?: SolutionResponse;
  structuredExplanation?: ExplanationResponse;
  structuredDebug?: DebugResponse;
  usage?: AIUsageInfo;
  error?: string;
  isStreaming?: boolean;
}

export interface ConversationSession {
  id: string;
  title: string;
  problemId: string | null;
  problem: ExtractedProblem | null;
  selectedLanguage: SupportedLanguage;
  messages: ChatMessage[];
  workspaceCode: string;
  createdAt: number;
  updatedAt: number;
}

export interface ConnectionStatusInfo {
  state: ConnectionState;
  mode: AIProviderMode;
  endpoint: string;
  model: string;
  availableModels: AIModelInfo[];
  lastCheckedAt: number | null;
  errorMessage?: string;
}

export interface PageContextSnapshot {
  tabId: number;
  url: string;
  title: string;
  platform: 'guvi' | 'generic' | 'unsupported';
  adapterName: string;
  contentScriptReady: boolean;
  problem: ExtractedProblem | null;
  detectedLanguage: SupportedLanguage | null;
  editor: EditorDetectionResult | null;
  executionOutput: ExecutionOutputResult | null;
  lastUpdatedAt: number;
  error?: string;
}

export type ErrorCategory = 'AI' | 'BROWSER' | 'EDITOR' | 'PROBLEM' | 'STORAGE' | 'VALIDATION';

export interface SerializedAppError {
  category: ErrorCategory;
  code: string;
  message: string;
  details?: string;
  recoverable: boolean;
}

export type MessageType =
  | 'READ_PROBLEM'
  | 'PROBLEM_DETECTED'
  | 'DETECT_LANGUAGE'
  | 'DETECT_EDITOR'
  | 'GET_EDITOR_CONTENT'
  | 'INSERT_CODE'
  | 'GET_EXECUTION_OUTPUT'
  | 'AI_REQUEST'
  | 'AI_RESPONSE'
  | 'AI_CANCEL'
  | 'AI_TEST_CONNECTION'
  | 'AI_LIST_MODELS'
  | 'CONNECTION_STATUS'
  | 'GET_PAGE_CONTEXT'
  | 'INJECT_CONTENT_SCRIPT'
  | 'PING';

export interface ExtensionMessage<T = unknown> {
  type: MessageType;
  requestId?: string;
  tabId?: number;
  payload?: T;
}

export interface MessageResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: SerializedAppError;
}

export interface InsertCodePayload {
  code: string;
  language: SupportedLanguage;
  userConfirmed: boolean;
}

export interface InsertCodeResult {
  inserted: boolean;
  editorKind: EditorKind;
  message: string;
}

export interface AIRequestPayload {
  requestId: string;
  task: 'chat' | 'solve' | 'explain' | 'debug';
  sessionId: string;
  prompt?: string;
  problem?: ExtractedProblem | null;
  language: SupportedLanguage;
  code?: string;
  compilerOutput?: string;
  runtimeErrors?: string;
  expectedOutput?: string;
  actualOutput?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  stream?: boolean;
}

export interface AIStreamChunkEvent {
  type: 'AI_RESPONSE';
  requestId: string;
  delta?: string;
  done: boolean;
  fullText?: string;
  usage?: AIUsageInfo;
  error?: SerializedAppError;
}
