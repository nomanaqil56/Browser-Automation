export type SupportedLanguage = 'C' | 'C++' | 'Java' | 'Python' | 'JavaScript';

export type AIProviderMode = 'gemini_web' | 'local' | 'cloud';

export type CloudProviderPreset =
  | 'google_gemini'
  | 'openai'
  | 'openrouter'
  | 'groq'
  | 'together'
  | 'custom';

export type ExecutionMode = 'visual_computer_use' | 'dom_fallback';

export type FinalTaskStatus =
  | 'COMPLETED'
  | 'COMPLETED_WITH_LIMITATIONS'
  | 'NEEDS_USER_APPROVAL'
  | 'NEEDS_USER_INPUT'
  | 'BLOCKED'
  | 'FAILED'
  | 'STOPPED_BY_USER';

export type ConnectionState =
  | 'connected'
  | 'connecting'
  | 'disconnected'
  | 'auth_failed'
  | 'model_unavailable'
  | 'request_failed';

export type GeminiConnectionState =
  | 'connected'
  | 'unauthenticated'
  | 'tab_not_found'
  | 'connecting'
  | 'generating'
  | 'ui_changed'
  | 'blocked_captcha'
  | 'rate_limited'
  | 'error';

export type PrivacySharingPolicy = 'minimal' | 'ask_before_send' | 'standard';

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

export interface GeminiWebConfig {
  preferredTabId: number | null;
  autoOpenTab: boolean;
  startFreshChatPerTask: boolean;
  responseTimeoutMs: number;
  sharingPolicy: PrivacySharingPolicy;
  maxContextChars: number;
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
  geminiWeb: GeminiWebConfig;
  local: LocalProviderConfig;
  cloud: CloudProviderConfig;
}

export interface AgentExecutionSettings {
  executionMode: ExecutionMode;
  visualFastMode: boolean;
  allowDomFallback: boolean;
  maxRetriesPerAction: number;
  maxTaskDurationMs: number;
  maxTotalActions: number;
  maxGeminiRequests: number;
  loopDetectionWindow: number;
  loopRepeatThreshold: number;
  requireApprovalForNavigation: boolean;
  requireApprovalForCodeInsertion: boolean;
  requireApprovalForFormSubmit: boolean;
  enableScreenshots: boolean;
  enableLocalLogging: boolean;
}

export interface ExtensionSettings {
  ai: AISettings;
  general: GeneralSettings;
  agent: AgentExecutionSettings;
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
  geminiStatus?: GeminiTabStatus;
}

export interface GeminiUIDiagnostics {
  hasComposer: boolean;
  hasSendButton: boolean;
  hasStopButton: boolean;
  hasSignInPrompt: boolean;
  hasAccountIndicator: boolean;
  hasCaptcha: boolean;
  hasRateLimitBanner: boolean;
}

export interface GeminiTabStatus {
  state: GeminiConnectionState;
  tabId: number | null;
  url: string;
  title: string;
  authenticated: boolean;
  interfaceReady: boolean;
  isGenerating: boolean;
  conversationUrl?: string;
  messageCount: number;
  lastCheckedAt: number;
  errorCode?: string;
  errorMessage?: string;
  diagnostics?: GeminiUIDiagnostics;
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
  isAssessmentRestricted?: boolean;
  assessmentIndicators?: string[];
  lastUpdatedAt: number;
  error?: string;
}

export type ErrorCategory =
  | 'AI'
  | 'GEMINI'
  | 'BROWSER'
  | 'EDITOR'
  | 'PROBLEM'
  | 'AGENT'
  | 'STORAGE'
  | 'VALIDATION';

export interface SerializedAppError {
  category: ErrorCategory;
  code: string;
  message: string;
  details?: string;
  recoverable: boolean;
}

export type BrowserActionType =
  | 'navigate'
  | 'open_tab'
  | 'switch_tab'
  | 'close_tab'
  | 'click'
  | 'type'
  | 'press_key'
  | 'scroll'
  | 'select_option'
  | 'read_page'
  | 'inspect_elements'
  | 'wait_for_element'
  | 'wait_for_navigation'
  | 'insert_code'
  | 'read_editor'
  | 'read_output'
  | 'capture_screenshot'
  | 'replan'
  | 'complete_task'
  | 'ask_user'
  | 'fail_task';

export type ActionCategory = 'read_only' | 'reversible' | 'sensitive' | 'irreversible' | 'prohibited';

export interface ElementLocator {
  accessibleName?: string;
  label?: string;
  role?: string;
  text?: string;
  placeholder?: string;
  testId?: string;
  selector?: string;
  domHint?: string;
  containerHint?: string;
  index?: number;
}

export interface ProposedAction {
  actionId: string;
  taskId: string;
  type: BrowserActionType;
  rationale: string;
  target?: ElementLocator;
  url?: string;
  tabId?: number;
  tabTitle?: string;
  text?: string;
  key?: string;
  modifiers?: Array<'ctrl' | 'alt' | 'shift' | 'meta'>;
  optionValue?: string;
  scrollDirection?: 'up' | 'down' | 'top' | 'bottom' | 'to_element';
  timeoutMs?: number;
  code?: string;
  language?: SupportedLanguage;
  replanTasks?: Array<{
    id?: string;
    description: string;
    priority?: TaskPriority;
    dependencies?: string[];
    executionMethod?: TaskExecutionMethod;
    completionCriteria?: string;
  }>;
  expectedOutcome: string;
  requiresApproval?: boolean;
  riskLevel?: 'low' | 'medium' | 'high';
  resultNote?: string;
}

export interface InteractiveElementDescriptor {
  refId: string;
  tag: string;
  role: string;
  accessibleName: string;
  label: string;
  text: string;
  placeholder: string;
  inputType?: string;
  disabled: boolean;
  readOnly: boolean;
  visible: boolean;
  selectorHint: string;
  containerContext?: string;
  value?: string;
}

export interface MediaPlaybackSummary {
  hasMedia: boolean;
  playing: boolean;
  paused: boolean;
  ended: boolean;
  currentTime: number;
  duration: number;
  readyState: number;
  title?: string;
  controlState?: 'playing' | 'paused' | 'unknown';
}

export interface PageObservation {
  tabId: number;
  url: string;
  title: string;
  origin: string;
  timestamp: number;
  visibleTextSummary: string;
  headings: string[];
  interactiveElements: InteractiveElementDescriptor[];
  alertsOrErrors: string[];
  platform: 'guvi' | 'generic' | 'unsupported';
  isAssessmentRestricted: boolean;
  assessmentIndicators: string[];
  problem?: ExtractedProblem | null;
  editor?: EditorDetectionResult | null;
  executionOutput?: ExecutionOutputResult | null;
  media?: MediaPlaybackSummary | null;
  domSignature: string;
}

export interface ActionExecutionResult {
  ok: boolean;
  actionType: BrowserActionType;
  summary: string;
  verifiedOutcome: boolean;
  stateChanged: boolean;
  partialSuccess?: boolean;
  evidence?: string[];
  data?: unknown;
  screenshotDataUrl?: string;
  error?: SerializedAppError;
  beforeUrl: string;
  afterUrl: string;
  timestamp: number;
}

export interface AgentInstructions {
  rawMarkdown: string;
  identity: {
    name: string;
    role: string;
    description: string;
  };
  userObjective: string;
  executionRules: string[];
  taskDecompositionRequirements: string[];
  browserPermissions: {
    allowedOrigins: string[];
    blockedOrigins: string[];
    requireApprovalActions: BrowserActionType[];
    allowNavigation: boolean;
    allowCodeInsertion: boolean;
    allowFormSubmission: boolean;
  };
  aiCommunicationRules: {
    minimumContextOnly: boolean;
    requirePreviewBeforeSend: boolean;
    maxContextChars: number;
    prohibitedData: string[];
    notes: string[];
  };
  errorRecoveryPolicies: {
    maxActionRetries: number;
    maxGeminiRetries: number;
    escalateAfterConsecutiveFailures: number;
    strategies: string[];
  };
  completionCriteria: string[];
  safetyBoundaries: {
    neverExtractCredentials: boolean;
    neverBypassAntiCheat: boolean;
    neverAutoSubmitAssessments: boolean;
    neverExecuteUntrustedScripts: boolean;
    rules: string[];
  };
  warnings: string[];
  conflicts: string[];
}

export type TaskPriority = 'high' | 'medium' | 'low';

export type TaskStatus =
  | 'pending'
  | 'in_progress'
  | 'completed'
  | 'failed'
  | 'blocked'
  | 'skipped';

export type TaskExecutionMethod =
  | 'browser_action'
  | 'gemini_reasoning'
  | 'code_generation'
  | 'verification'
  | 'user_assisted';

export interface TaskRetryPolicy {
  maxRetries: number;
  backoffMs: number;
  attempts: number;
}

export interface AgentTask {
  id: string;
  description: string;
  priority: TaskPriority;
  dependencies: string[];
  status: TaskStatus;
  executionMethod: TaskExecutionMethod;
  completionCriteria: string;
  expectedResult?: string;
  actualResult?: string;
  evidence?: string[];
  missingRequirements?: string[];
  recoveryHistory?: string[];
  verificationStatus?: 'unverified' | 'verified' | 'failed';
  retryPolicy: TaskRetryPolicy;
  lastError?: string;
  resultSummary?: string;
  startedAt?: number;
  completedAt?: number;
}

export interface ExecutionPlan {
  planId: string;
  objective: string;
  targetWebsites: string[];
  requiredResources: string[];
  constraints: string[];
  completionConditions: string[];
  status: 'understanding' | 'planning' | 'ready' | 'executing' | 'completed' | 'failed';
  tasks: AgentTask[];
  createdAt: number;
  updatedAt: number;
}

export type CompanionConnectionState =
  | 'connected'
  | 'disconnected'
  | 'not_installed'
  | 'permission_denied'
  | 'screen_unavailable'
  | 'connecting'
  | 'error';

export interface NativeCompanionStatus {
  state: CompanionConnectionState;
  hostName: string;
  connected: boolean;
  version?: string;
  platform?: string;
  dpiAwareness?: string;
  extensionId?: string;
  browserProcess?: string;
  screenAvailable?: boolean;
  virtualDesktop?: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  lastCheckedAt: number;
  lastError?: string;
  installCommand?: string;
}

export interface VisionCapabilityInfo {
  supportsVision: boolean;
  mode: AIProviderMode;
  model: string;
  reason: string;
  recommendedModel?: string;
}

export interface ScreenCaptureResult {
  ok: boolean;
  scope: 'browser_window' | 'desktop';
  mimeType: 'image/jpeg' | 'image/png';
  dataUrl: string;
  byteLength: number;
  imageWidth: number;
  imageHeight: number;
  screenLeft: number;
  screenTop: number;
  screenWidth: number;
  screenHeight: number;
  dpiScale: number;
  safeMaxScreenX?: number;
  sidePanelWidthPx?: number;
  virtualDesktop: {
    left: number;
    top: number;
    width: number;
    height: number;
  };
  window?: {
    hwnd: number;
    title: string;
    processName: string;
    bounds: {
      left: number;
      top: number;
      right: number;
      bottom: number;
      width: number;
      height: number;
    };
    dpiScale: number;
  };
  capturedAt: number;
}

export type VisualActionType =
  | 'open_tab'
  | 'navigate'
  | 'click'
  | 'double_click'
  | 'right_click'
  | 'move_mouse'
  | 'drag'
  | 'type'
  | 'press_key'
  | 'hotkey'
  | 'scroll'
  | 'wait'
  | 'focus_window'
  | 'replan'
  | 'ask_user'
  | 'request_approval'
  | 'complete'
  | 'fail';

export interface VisualProposedAction {
  actionId: string;
  taskId: string;
  observation: string;
  target: string;
  action: VisualActionType;
  url?: string;
  location?: { x: number; y: number };
  endLocation?: { x: number; y: number };
  coordinateSpace?: 'image' | 'screen' | 'normalized';
  text?: string;
  key?: string;
  modifiers?: Array<'ctrl' | 'alt' | 'shift' | 'meta'>;
  scrollDelta?: number;
  scrollDirection?: 'up' | 'down';
  waitMs?: number;
  isSensitive?: boolean;
  isCredentialField?: boolean;
  credentialPromptLabel?: string;
  reason: string;
  expectedResult: string;
  riskLevel?: 'low' | 'medium' | 'high';
  requiresApproval?: boolean;
  finalReport?: {
    objectiveCompleted: boolean;
    summary: string;
    expectedResults: string[];
    actualResults: string[];
    evidence: string[];
    remainingGaps: string[];
  };
}

export interface PendingUserInputRequest {
  id: string;
  taskId: string;
  kind: 'credential' | 'clarification' | 'login' | 'captcha' | 'companion_setup' | 'verification';
  prompt: string;
  reason: string;
  secret?: boolean;
  targetLocation?: { x: number; y: number };
  targetLabel?: string;
  createdAt: number;
}

export type AgentSessionStatus =
  | 'idle'
  | 'planning'
  | 'running'
  | 'paused'
  | 'waiting_approval'
  | 'waiting_user_input'
  | 'waiting_context_preview'
  | 'waiting_provider_fallback'
  | 'paused_ambiguous'
  | 'recovering'
  | 'completed'
  | 'stopped'
  | 'failed';

export type ActivityPhase =
  | 'understanding'
  | 'planning'
  | 'connecting_gemini'
  | 'observing_screen'
  | 'analyzing_screen'
  | 'mouse_keyboard_action'
  | 'inspecting_page'
  | 'waiting_approval'
  | 'waiting_user_input'
  | 'executing_action'
  | 'verifying_result'
  | 'recovering'
  | 'completed'
  | 'stopped'
  | 'error';

export interface ActivityLogEntry {
  id: string;
  timestamp: number;
  phase: ActivityPhase;
  level: 'info' | 'success' | 'warn' | 'error';
  title: string;
  detail?: string;
  taskId?: string;
  actionType?: BrowserActionType;
}

export interface PendingApprovalRequest {
  id: string;
  taskId: string;
  action: ProposedAction;
  actionCategory?: ActionCategory;
  reason: string;
  targetUrl: string;
  createdAt: number;
}

export interface PendingProviderFallback {
  id: string;
  reason: string;
  failedMode: AIProviderMode;
  suggestedMode: 'local' | 'cloud';
  endpoint: string;
  model: string;
  requiresDataDisclosure: boolean;
  createdAt: number;
}

export interface TabObservationSummary {
  tabId: number;
  url: string;
  title: string;
  summary: string;
  capturedAt: number;
}

export type ViewportIndicatorStatus = 'idle' | 'active' | 'waiting' | 'error' | 'failed' | 'completed';

export type ViewportIndicatorPhase =
  | 'idle'
  | 'observing'
  | 'analyzing'
  | 'interacting'
  | 'inspecting'
  | 'clicking'
  | 'typing'
  | 'scrolling'
  | 'navigating'
  | 'executing'
  | 'verifying'
  | 'recovering'
  | 'waiting'
  | 'failed'
  | 'error'
  | 'completed';

export interface ViewportActivityIndicatorPayload {
  status: ViewportIndicatorStatus;
  phase: ViewportIndicatorPhase;
  label: string;
  autoHideMs?: number;
}

export interface ProviderAvailabilityInfo {
  activeMode: AIProviderMode;
  activeSupportsVision?: boolean;
  visionReason?: string;
  recommendedVisionModel?: string;
  geminiReady: boolean;
  geminiState: GeminiConnectionState;
  localReady: boolean;
  localEndpoint: string;
  localModels: AIModelInfo[];
  cloudConfigured: boolean;
  recommendedMode: AIProviderMode;
}

export interface FinalVerificationReport {
  objectiveCompleted: boolean;
  summary: string;
  verdictStyle?: 'concise' | 'summary' | 'structured' | 'failure';
  mediaVerified?: boolean;
  expectedResults?: string[];
  actualResults?: string[];
  evidence?: string[];
  remainingGaps: string[];
  recoveryHistory?: string[];
  verifiedAt: number;
}

export type ExecutionEventType =
  | 'task_started'
  | 'plan_created'
  | 'browser_window_activated'
  | 'tab_created'
  | 'navigation_started'
  | 'page_observed'
  | 'analysis_started'
  | 'target_identified'
  | 'mouse_action_started'
  | 'mouse_action_completed'
  | 'keyboard_action_started'
  | 'keyboard_action_completed'
  | 'verification_started'
  | 'verification_passed'
  | 'verification_failed'
  | 'recovery_started'
  | 'task_completed'
  | 'task_failed';

export interface ExecutionEvent {
  id: string;
  type: ExecutionEventType;
  timestamp: number;
  text: string;
  detail?: string;
  taskId?: string;
  tabId?: number;
  status: 'active' | 'done' | 'waiting' | 'warn' | 'error';
}

export interface PendingContextPreview {
  id: string;
  promptPreview: string;
  targetOrigin: string;
  dataSummary: string[];
  createdAt: number;
}

export interface ActionHistoryRecord {
  taskId: string;
  actionType: BrowserActionType;
  fingerprint: string;
  url: string;
  ok: boolean;
  timestamp: number;
}

export interface ExecutionCheckpoint {
  checkpointId: string;
  timestamp: number;
  taskId: string | null;
  phase: ActivityPhase;
  actionType?: BrowserActionType;
  consequential: boolean;
  urlBefore: string;
  domSignatureBefore: string;
  outcome: 'pending' | 'succeeded' | 'failed';
}

export interface AutonomousSessionState {
  sessionId: string;
  objective: string;
  status: AgentSessionStatus;
  executionMode?: ExecutionMode;
  finalStatus?: FinalTaskStatus;
  agentMdSource: string;
  parsedInstructions: AgentInstructions;
  targetTabId: number | null;
  geminiTabId: number | null;
  plan: ExecutionPlan | null;
  currentTaskId: string | null;
  currentAction: ProposedAction | null;
  pendingApproval: PendingApprovalRequest | null;
  pendingUserInput?: PendingUserInputRequest | null;
  pendingContextPreview: PendingContextPreview | null;
  pendingProviderFallback?: PendingProviderFallback | null;
  activeReasoningMode?: AIProviderMode;
  companionStatus?: NativeCompanionStatus;
  visionCapability?: VisionCapabilityInfo;
  activityLog: ActivityLogEntry[];
  events?: ExecutionEvent[];
  liveStatusText?: string;
  actionHistory: ActionHistoryRecord[];
  checkpoints: ExecutionCheckpoint[];
  tabObservations?: Record<number, TabObservationSummary>;
  retryCounters: Record<string, number>;
  verificationAttempts?: number;
  totalActionsExecuted: number;
  visualActionCount?: number;
  domFallbackUsed?: boolean;
  totalGeminiRequests: number;
  lastSuccessfulResponseAt?: number;
  lastObservation: PageObservation | null;
  lastSuccessfulAction: ActionExecutionResult | null;
  lastScreenshotDataUrl?: string;
  viewportActivity?: ViewportActivityIndicatorPayload;
  recoveryNotes: string[];
  blockerReason?: string;
  permissionRequiredUrl?: string;
  finalSummary?: string;
  finalVerification?: FinalVerificationReport;
  createdAt: number;
  updatedAt: number;
  startedAt?: number;
  completedAt?: number;
}

export interface BrowserTabInfo {
  id: number;
  url: string;
  title: string;
  active: boolean;
  windowId?: number;
  isGemini: boolean;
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
  | 'AI_DETECT_PROVIDERS'
  | 'CONNECTION_STATUS'
  | 'GET_PAGE_CONTEXT'
  | 'INJECT_CONTENT_SCRIPT'
  | 'PING'
  // Gemini Web Session messages
  | 'GEMINI_CHECK_STATUS'
  | 'GEMINI_SEND_PROMPT'
  | 'GEMINI_CANCEL_PROMPT'
  | 'GEMINI_NEW_CHAT'
  | 'GEMINI_OPEN_TAB'
  | 'GEMINI_FIND_TABS'
  // Browser Automation Controller messages
  | 'BROWSER_OBSERVE_PAGE'
  | 'BROWSER_EXECUTE_ACTION'
  | 'BROWSER_LIST_TABS'
  | 'BROWSER_ACTIVITY_INDICATOR'
  // Autonomous Agent Orchestrator messages
  | 'AGENT_START_TASK'
  | 'AGENT_PAUSE'
  | 'AGENT_RESUME'
  | 'AGENT_STOP'
  | 'AGENT_RETRY'
  | 'AGENT_CLEAR_SESSION'
  | 'AGENT_GET_STATE'
  | 'AGENT_RESOLVE_APPROVAL'
  | 'AGENT_SUBMIT_USER_INPUT'
  | 'AGENT_RESOLVE_CONTEXT_PREVIEW'
  | 'AGENT_RESOLVE_PROVIDER_FALLBACK'
  | 'AGENT_UPDATE_AGENT_MD'
  | 'AGENT_GET_AGENT_MD'
  | 'AGENT_STATE_CHANGED'
  // Windows Native Computer-Use Companion messages
  | 'COMPANION_CHECK_STATUS'
  | 'COMPANION_CAPTURE_SCREEN'
  | 'COMPANION_EMERGENCY_STOP';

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
