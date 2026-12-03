import { LANGUAGE_ALIASES, SUPPORTED_LANGUAGES } from './constants';
import { CodePilotError } from './errors';
import type {
  AgentTask,
  BrowserActionType,
  DebugResponse,
  ElementLocator,
  ExecutionPlan,
  ExplanationResponse,
  ExtensionMessage,
  ExtractedProblem,
  InsertCodePayload,
  MessageType,
  ProposedAction,
  SolutionResponse,
  SupportedLanguage,
  TaskExecutionMethod,
  TaskPriority,
  TaskStatus,
  VisualActionType,
  VisualProposedAction,
} from './types';

const VALID_VISUAL_ACTION_TYPES: ReadonlySet<VisualActionType> = new Set<VisualActionType>([
  'open_tab',
  'navigate',
  'click',
  'double_click',
  'right_click',
  'move_mouse',
  'drag',
  'type',
  'press_key',
  'hotkey',
  'scroll',
  'wait',
  'focus_window',
  'replan',
  'ask_user',
  'request_approval',
  'complete',
  'fail',
]);

const VALID_MESSAGE_TYPES: ReadonlySet<MessageType> = new Set<MessageType>([
  'READ_PROBLEM',
  'PROBLEM_DETECTED',
  'DETECT_LANGUAGE',
  'DETECT_EDITOR',
  'GET_EDITOR_CONTENT',
  'INSERT_CODE',
  'GET_EXECUTION_OUTPUT',
  'AI_REQUEST',
  'AI_RESPONSE',
  'AI_CANCEL',
  'AI_TEST_CONNECTION',
  'AI_LIST_MODELS',
  'AI_DETECT_PROVIDERS',
  'CONNECTION_STATUS',
  'GET_PAGE_CONTEXT',
  'INJECT_CONTENT_SCRIPT',
  'PING',
  'GEMINI_CHECK_STATUS',
  'GEMINI_SEND_PROMPT',
  'GEMINI_CANCEL_PROMPT',
  'GEMINI_NEW_CHAT',
  'GEMINI_OPEN_TAB',
  'GEMINI_FIND_TABS',
  'BROWSER_OBSERVE_PAGE',
  'BROWSER_EXECUTE_ACTION',
  'BROWSER_LIST_TABS',
  'BROWSER_ACTIVITY_INDICATOR',
  'AGENT_START_TASK',
  'AGENT_PAUSE',
  'AGENT_RESUME',
  'AGENT_STOP',
  'AGENT_RETRY',
  'AGENT_CLEAR_SESSION',
  'AGENT_GET_STATE',
  'AGENT_RESOLVE_APPROVAL',
  'AGENT_SUBMIT_USER_INPUT',
  'AGENT_RESOLVE_CONTEXT_PREVIEW',
  'AGENT_RESOLVE_PROVIDER_FALLBACK',
  'AGENT_UPDATE_AGENT_MD',
  'AGENT_GET_AGENT_MD',
  'AGENT_STATE_CHANGED',
  'COMPANION_CHECK_STATUS',
  'COMPANION_CAPTURE_SCREEN',
  'COMPANION_EMERGENCY_STOP',
]);

export const VALID_BROWSER_ACTION_TYPES: ReadonlySet<BrowserActionType> = new Set<BrowserActionType>([
  'navigate',
  'open_tab',
  'switch_tab',
  'close_tab',
  'click',
  'type',
  'press_key',
  'scroll',
  'select_option',
  'read_page',
  'inspect_elements',
  'wait_for_element',
  'wait_for_navigation',
  'insert_code',
  'read_editor',
  'read_output',
  'capture_screenshot',
  'replan',
  'complete_task',
  'ask_user',
  'fail_task',
]);

export function normalizeLanguage(raw: string | null | undefined): SupportedLanguage | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const exact = SUPPORTED_LANGUAGES.find(
    (lang) => lang.toLowerCase() === trimmed.toLowerCase()
  );
  if (exact) return exact;

  const normalizedKey = trimmed.toLowerCase().replace(/\s+/g, ' ');
  if (normalizedKey in LANGUAGE_ALIASES) {
    return LANGUAGE_ALIASES[normalizedKey] ?? null;
  }

  for (const [alias, lang] of Object.entries(LANGUAGE_ALIASES)) {
    if (normalizedKey.includes(alias)) {
      return lang;
    }
  }
  return null;
}

export function isValidExtensionMessage(message: unknown): message is ExtensionMessage {
  if (typeof message !== 'object' || message === null) return false;
  const candidate = message as Record<string, unknown>;
  if (typeof candidate.type !== 'string') return false;
  return VALID_MESSAGE_TYPES.has(candidate.type as MessageType);
}

export function validateInsertCodePayload(payload: unknown): InsertCodePayload {
  if (typeof payload !== 'object' || payload === null) {
    throw new CodePilotError('VALIDATION', 'INVALID_PAYLOAD', 'Insert code payload must be an object.');
  }
  const obj = payload as Record<string, unknown>;
  if (typeof obj.code !== 'string' || obj.code.trim().length === 0) {
    throw new CodePilotError('VALIDATION', 'EMPTY_CODE', 'Cannot insert empty code into editor.');
  }
  if (obj.userConfirmed !== true) {
    throw new CodePilotError(
      'EDITOR',
      'USER_CONFIRMATION_REQUIRED',
      'Explicit user confirmation is required before inserting code into the page editor.'
    );
  }
  const lang = typeof obj.language === 'string' ? normalizeLanguage(obj.language) : null;
  if (!lang) {
    throw new CodePilotError('VALIDATION', 'INVALID_LANGUAGE', 'Unsupported programming language specified.');
  }
  return {
    code: obj.code,
    language: lang,
    userConfirmed: true,
  };
}

export function validateExtractedProblem(problem: unknown): ExtractedProblem {
  if (typeof problem !== 'object' || problem === null) {
    throw new CodePilotError('PROBLEM', 'PROBLEM_INCOMPLETE', 'No problem data was provided.');
  }
  const p = problem as Partial<ExtractedProblem>;
  const title = typeof p.title === 'string' ? p.title.trim() : '';
  const statement = typeof p.statement === 'string' ? p.statement.trim() : '';

  if (!title && !statement) {
    throw new CodePilotError(
      'PROBLEM',
      'PROBLEM_INCOMPLETE',
      'Both problem title and statement are empty. Please inspect the page or enter the problem manually.'
    );
  }

  if (statement.length < 15) {
    throw new CodePilotError(
      'PROBLEM',
      'PROBLEM_INCOMPLETE',
      'Problem description appears incomplete (fewer than 15 characters). Please review or complete it manually.'
    );
  }

  return {
    id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `problem-${Date.now()}`,
    sourceUrl: typeof p.sourceUrl === 'string' ? p.sourceUrl : '',
    platform: typeof p.platform === 'string' && p.platform.trim() ? p.platform : 'unknown',
    title: title || 'Untitled Problem',
    statement,
    inputFormat: typeof p.inputFormat === 'string' ? p.inputFormat.trim() : '',
    outputFormat: typeof p.outputFormat === 'string' ? p.outputFormat.trim() : '',
    constraints: Array.isArray(p.constraints)
      ? p.constraints.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : [],
    examples: Array.isArray(p.examples)
      ? p.examples.filter(
          (ex): ex is { input: string; output: string; explanation?: string } =>
            typeof ex === 'object' &&
            ex !== null &&
            typeof ex.input === 'string' &&
            typeof ex.output === 'string'
        )
      : [],
    sampleTestCases: Array.isArray(p.sampleTestCases)
      ? p.sampleTestCases.filter(
          (tc): tc is { input: string; output: string; explanation?: string } =>
            typeof tc === 'object' &&
            tc !== null &&
            typeof tc.input === 'string' &&
            typeof tc.output === 'string'
        )
      : [],
    detectedLanguage: p.detectedLanguage ? normalizeLanguage(p.detectedLanguage) : null,
    difficulty: typeof p.difficulty === 'string' ? p.difficulty : undefined,
    tags: Array.isArray(p.tags) ? p.tags.filter((t): t is string => typeof t === 'string') : undefined,
    extractedAt: typeof p.extractedAt === 'number' ? p.extractedAt : Date.now(),
    extractionWarnings: Array.isArray(p.extractionWarnings)
      ? p.extractionWarnings.filter((w): w is string => typeof w === 'string')
      : [],
  };
}

export function validateSolutionResponse(
  raw: unknown,
  fallbackLanguage?: SupportedLanguage
): SolutionResponse {
  if (typeof raw !== 'object' || raw === null) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Solution payload is not an object.');
  }
  const obj = raw as Record<string, unknown>;
  const language =
    (typeof obj.language === 'string' ? normalizeLanguage(obj.language) : null) ??
    fallbackLanguage ??
    null;

  if (!language) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Solution response has missing or unsupported language.');
  }

  const code = typeof obj.code === 'string' ? obj.code.trim() : '';
  if (!code) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Solution response does not contain source code.');
  }

  const approach =
    typeof obj.approach === 'string' && obj.approach.trim().length > 0
      ? obj.approach.trim()
      : 'Algorithmic solution generated for the given constraints.';

  const timeComplexity =
    typeof obj.timeComplexity === 'string' && obj.timeComplexity.trim().length > 0
      ? obj.timeComplexity.trim()
      : 'Not specified';

  const spaceComplexity =
    typeof obj.spaceComplexity === 'string' && obj.spaceComplexity.trim().length > 0
      ? obj.spaceComplexity.trim()
      : 'Not specified';

  const edgeCases = Array.isArray(obj.edgeCases)
    ? obj.edgeCases.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  const notes = Array.isArray(obj.notes)
    ? obj.notes.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];

  return {
    language,
    approach,
    code,
    timeComplexity,
    spaceComplexity,
    edgeCases,
    notes,
    recoveredFromPartial: obj.recoveredFromPartial === true ? true : undefined,
  };
}

export function validateExplanationResponse(raw: unknown): ExplanationResponse {
  if (typeof raw !== 'object' || raw === null) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Explanation payload is not an object.');
  }
  const obj = raw as Record<string, unknown>;
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (!summary) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Explanation response is missing a summary.');
  }
  return {
    summary,
    algorithmWalkthrough: Array.isArray(obj.algorithmWalkthrough)
      ? obj.algorithmWalkthrough.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    importantVariables: Array.isArray(obj.importantVariables)
      ? obj.importantVariables.filter(
          (v): v is { name: string; purpose: string } =>
            typeof v === 'object' &&
            v !== null &&
            typeof (v as Record<string, unknown>).name === 'string' &&
            typeof (v as Record<string, unknown>).purpose === 'string'
        )
      : [],
    functions: Array.isArray(obj.functions)
      ? obj.functions.filter(
          (f): f is { name: string; purpose: string } =>
            typeof f === 'object' &&
            f !== null &&
            typeof (f as Record<string, unknown>).name === 'string' &&
            typeof (f as Record<string, unknown>).purpose === 'string'
        )
      : [],
    timeComplexity:
      typeof obj.timeComplexity === 'string' && obj.timeComplexity.trim()
        ? obj.timeComplexity.trim()
        : 'Not specified',
    spaceComplexity:
      typeof obj.spaceComplexity === 'string' && obj.spaceComplexity.trim()
        ? obj.spaceComplexity.trim()
        : 'Not specified',
  };
}

export function validateDebugResponse(raw: unknown): DebugResponse {
  if (typeof raw !== 'object' || raw === null) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Debug payload is not an object.');
  }
  const obj = raw as Record<string, unknown>;
  const validErrorTypes = new Set([
    'syntax',
    'type',
    'logic',
    'input_handling',
    'boundary',
    'performance',
    'unknown',
  ]);
  const errorType =
    typeof obj.errorType === 'string' && validErrorTypes.has(obj.errorType)
      ? (obj.errorType as DebugResponse['errorType'])
      : 'unknown';

  const errorExplanation = typeof obj.errorExplanation === 'string' ? obj.errorExplanation.trim() : '';
  const rootCause = typeof obj.rootCause === 'string' ? obj.rootCause.trim() : '';
  const correctedCode = typeof obj.correctedCode === 'string' ? obj.correctedCode.trim() : '';

  if (!errorExplanation && !rootCause && !correctedCode) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Debug response did not include analysis or corrected code.');
  }

  return {
    errorType,
    errorExplanation: errorExplanation || 'Issue analyzed.',
    rootCause: rootCause || 'See explanation.',
    correctedCode,
    changesExplanation: Array.isArray(obj.changesExplanation)
      ? obj.changesExplanation.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : [],
  };
}

export function validateElementLocator(raw: unknown): ElementLocator | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined;
  const obj = raw as Record<string, unknown>;
  const locator: ElementLocator = {};
  if (typeof obj.accessibleName === 'string' && obj.accessibleName.trim()) {
    locator.accessibleName = obj.accessibleName.trim();
  }
  if (typeof obj.label === 'string' && obj.label.trim()) {
    locator.label = obj.label.trim();
  }
  if (typeof obj.role === 'string' && obj.role.trim()) {
    locator.role = obj.role.trim();
  }
  if (typeof obj.text === 'string' && obj.text.trim()) {
    locator.text = obj.text.trim();
  }
  if (typeof obj.placeholder === 'string' && obj.placeholder.trim()) {
    locator.placeholder = obj.placeholder.trim();
  }
  if (typeof obj.testId === 'string' && obj.testId.trim()) {
    locator.testId = obj.testId.trim();
  }
  if (typeof obj.selector === 'string' && obj.selector.trim()) {
    locator.selector = obj.selector.trim();
  }
  if (typeof obj.domHint === 'string' && obj.domHint.trim()) {
    locator.domHint = obj.domHint.trim();
  }
  if (typeof obj.containerHint === 'string' && obj.containerHint.trim()) {
    locator.containerHint = obj.containerHint.trim();
  }
  if (typeof obj.index === 'number' && Number.isInteger(obj.index) && obj.index >= 0) {
    locator.index = obj.index;
  }
  return Object.keys(locator).length > 0 ? locator : undefined;
}

export function validateProposedAction(raw: unknown, fallbackTaskId = 'task-001'): ProposedAction {
  if (typeof raw !== 'object' || raw === null) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Proposed action payload must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const rawType = typeof obj.type === 'string' ? obj.type.trim() : '';
  if (!VALID_BROWSER_ACTION_TYPES.has(rawType as BrowserActionType)) {
    throw new CodePilotError(
      'AGENT',
      'ACTION_REJECTED',
      `Unsupported or unsafe action type proposed: "${rawType || 'missing'}".`
    );
  }
  const type = rawType as BrowserActionType;

  const actionId =
    typeof obj.actionId === 'string' && obj.actionId.trim()
      ? obj.actionId.trim()
      : `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  const taskId =
    typeof obj.taskId === 'string' && obj.taskId.trim()
      ? obj.taskId.trim()
      : fallbackTaskId;

  const rationale =
    typeof obj.rationale === 'string' && obj.rationale.trim()
      ? obj.rationale.trim()
      : `Execute ${type} step`;

  const expectedOutcome =
    typeof obj.expectedOutcome === 'string' && obj.expectedOutcome.trim()
      ? obj.expectedOutcome.trim()
      : `Action ${type} completes cleanly`;

  const target = validateElementLocator(obj.target);
  const url = typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : undefined;
  const tabId =
    typeof obj.tabId === 'number' && Number.isInteger(obj.tabId) && obj.tabId >= 0
      ? obj.tabId
      : undefined;
  const tabTitle =
    typeof obj.tabTitle === 'string' && obj.tabTitle.trim() ? obj.tabTitle.trim() : undefined;
  const text = typeof obj.text === 'string' ? obj.text : undefined;
  const key = typeof obj.key === 'string' && obj.key.trim() ? obj.key.trim() : undefined;
  const modifiers = Array.isArray(obj.modifiers)
    ? obj.modifiers.filter((m): m is 'ctrl' | 'alt' | 'shift' | 'meta' =>
        typeof m === 'string' && ['ctrl', 'alt', 'shift', 'meta'].includes(m)
      )
    : undefined;
  const replanTasks = Array.isArray(obj.replanTasks)
    ? (obj.replanTasks as ProposedAction['replanTasks'])
    : Array.isArray(obj.tasks)
      ? (obj.tasks as ProposedAction['replanTasks'])
      : undefined;
  const optionValue = typeof obj.optionValue === 'string' ? obj.optionValue : undefined;
  const code = typeof obj.code === 'string' ? obj.code : undefined;
  const language = typeof obj.language === 'string' ? normalizeLanguage(obj.language) ?? undefined : undefined;
  const scrollDirection =
    typeof obj.scrollDirection === 'string' &&
    ['up', 'down', 'top', 'bottom', 'to_element'].includes(obj.scrollDirection)
      ? (obj.scrollDirection as ProposedAction['scrollDirection'])
      : undefined;
  const timeoutMs =
    typeof obj.timeoutMs === 'number' && Number.isFinite(obj.timeoutMs)
      ? Math.max(500, Math.min(60000, Math.round(obj.timeoutMs)))
      : undefined;
  const riskLevel =
    obj.riskLevel === 'high' || obj.riskLevel === 'medium' || obj.riskLevel === 'low'
      ? obj.riskLevel
      : undefined;

  if ((type === 'navigate' || type === 'open_tab') && (!url || !isValidHttpUrl(url))) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', `${type} action requires a valid http(s) URL.`);
  }

  if (type === 'switch_tab' && tabId === undefined && !tabTitle && !url) {
    throw new CodePilotError(
      'AGENT',
      'ACTION_REJECTED',
      'switch_tab action requires tabId, tabTitle, or url.'
    );
  }

  if ((type === 'click' || type === 'wait_for_element') && !target) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', `Action "${type}" requires a target element locator.`);
  }

  if (type === 'type' && (!target || typeof text !== 'string')) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'Type action requires both a target locator and text.');
  }

  if (type === 'press_key' && !key) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'press_key action requires a key name.');
  }

  if (type === 'select_option' && (!target || (!optionValue && !text))) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'Select option action requires target and optionValue.');
  }

  if (type === 'insert_code' && (!code || !code.trim())) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'Insert code action requires non-empty code.');
  }

  return {
    actionId,
    taskId,
    type,
    rationale,
    target,
    url,
    tabId,
    tabTitle,
    text,
    key,
    modifiers,
    replanTasks,
    optionValue: optionValue ?? text,
    scrollDirection,
    timeoutMs,
    code,
    language,
    expectedOutcome,
    requiresApproval: obj.requiresApproval === true,
    riskLevel,
    resultNote: typeof obj.resultNote === 'string' ? obj.resultNote.trim() : undefined,
  };
}

export function validateExecutionPlan(raw: unknown, fallbackObjective = ''): ExecutionPlan {
  if (typeof raw !== 'object' || raw === null) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Execution plan must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const rawTasks = Array.isArray(obj.tasks) ? obj.tasks : [];
  if (rawTasks.length === 0) {
    throw new CodePilotError('AGENT', 'INVALID_PLAN', 'Execution plan must contain at least one task.');
  }

  const validPriorities = new Set<TaskPriority>(['high', 'medium', 'low']);
  const validStatuses = new Set<TaskStatus>([
    'pending',
    'in_progress',
    'completed',
    'failed',
    'blocked',
    'skipped',
  ]);
  const validMethods = new Set<TaskExecutionMethod>([
    'browser_action',
    'gemini_reasoning',
    'code_generation',
    'verification',
    'user_assisted',
  ]);

  const tasks: AgentTask[] = rawTasks.map((t, index) => {
    const item = (typeof t === 'object' && t !== null ? t : {}) as Record<string, unknown>;
    const id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : `task-${String(index + 1).padStart(3, '0')}`;
    const description =
      typeof item.description === 'string' && item.description.trim()
        ? item.description.trim()
        : `Step ${index + 1}`;
    const priority: TaskPriority =
      typeof item.priority === 'string' && validPriorities.has(item.priority as TaskPriority)
        ? (item.priority as TaskPriority)
        : 'medium';
    const status: TaskStatus =
      typeof item.status === 'string' && validStatuses.has(item.status as TaskStatus)
        ? (item.status as TaskStatus)
        : 'pending';
    const executionMethod: TaskExecutionMethod =
      typeof item.executionMethod === 'string' &&
      validMethods.has(item.executionMethod as TaskExecutionMethod)
        ? (item.executionMethod as TaskExecutionMethod)
        : 'browser_action';
    const dependencies = Array.isArray(item.dependencies)
      ? item.dependencies.filter((d): d is string => typeof d === 'string' && d.trim().length > 0)
      : [];
    const completionCriteria =
      typeof item.completionCriteria === 'string' && item.completionCriteria.trim()
        ? item.completionCriteria.trim()
        : `Task "${description}" verified complete`;
    const expectedResult =
      typeof item.expectedResult === 'string' && item.expectedResult.trim()
        ? item.expectedResult.trim()
        : completionCriteria;
    const rawRetry = (
      typeof item.retryPolicy === 'object' && item.retryPolicy !== null ? item.retryPolicy : {}
    ) as Record<string, unknown>;

    return {
      id,
      description,
      priority,
      dependencies,
      status,
      executionMethod,
      completionCriteria,
      expectedResult,
      verificationStatus: status === 'completed' ? ('verified' as const) : ('unverified' as const),
      retryPolicy: {
        maxRetries:
          typeof rawRetry.maxRetries === 'number' && rawRetry.maxRetries >= 0
            ? Math.min(5, Math.round(rawRetry.maxRetries))
            : 3,
        backoffMs:
          typeof rawRetry.backoffMs === 'number' && rawRetry.backoffMs >= 0
            ? Math.min(15000, Math.round(rawRetry.backoffMs))
            : 1000,
        attempts:
          typeof rawRetry.attempts === 'number' && rawRetry.attempts >= 0
            ? Math.round(rawRetry.attempts)
            : 0,
      },
    };
  });

  const now = Date.now();
  return {
    planId:
      typeof obj.planId === 'string' && obj.planId.trim()
        ? obj.planId.trim()
        : `plan-${now}`,
    objective:
      typeof obj.objective === 'string' && obj.objective.trim()
        ? obj.objective.trim()
        : fallbackObjective || 'Complete browser workflow',
    targetWebsites: Array.isArray(obj.targetWebsites)
      ? obj.targetWebsites.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    requiredResources: Array.isArray(obj.requiredResources)
      ? obj.requiredResources.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    constraints: Array.isArray(obj.constraints)
      ? obj.constraints.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    completionConditions: Array.isArray(obj.completionConditions)
      ? obj.completionConditions.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
      : [],
    status: 'ready',
    tasks,
    createdAt: now,
    updatedAt: now,
  };
}

export function validateVisualProposedAction(
  raw: unknown,
  fallbackTaskId = 'task-001'
): VisualProposedAction {
  if (typeof raw !== 'object' || raw === null) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Visual action payload must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const rawAction = typeof obj.action === 'string' ? obj.action.trim().toLowerCase() : '';
  if (!VALID_VISUAL_ACTION_TYPES.has(rawAction as VisualActionType)) {
    throw new CodePilotError(
      'AGENT',
      'ACTION_REJECTED',
      `Unsupported or unsafe visual action proposed: "${rawAction || 'missing'}".`
    );
  }
  const action = rawAction as VisualActionType;

  const parsePoint = (candidate: unknown): { x: number; y: number } | undefined => {
    if (typeof candidate !== 'object' || candidate === null) return undefined;
    const p = candidate as Record<string, unknown>;
    if (typeof p.x === 'number' && Number.isFinite(p.x) && typeof p.y === 'number' && Number.isFinite(p.y)) {
      return { x: p.x, y: p.y };
    }
    return undefined;
  };

  const location = parsePoint(obj.location);
  const endLocation = parsePoint(obj.endLocation);
  const url = typeof obj.url === 'string' && obj.url.trim() ? obj.url.trim() : undefined;

  if ((action === 'open_tab' || action === 'navigate') && (!url || !isValidHttpUrl(url))) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', `Visual action "${action}" requires a valid http(s) URL.`);
  }

  if (
    (action === 'click' ||
      action === 'double_click' ||
      action === 'right_click' ||
      action === 'move_mouse') &&
    !location
  ) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', `Visual action "${action}" requires {x, y} location.`);
  }
  if (action === 'drag' && (!location || !endLocation)) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'Visual action "drag" requires location and endLocation.');
  }
  if (action === 'type' && typeof obj.text !== 'string') {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'Visual action "type" requires text.');
  }
  if (action === 'press_key' && (typeof obj.key !== 'string' || !obj.key.trim())) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'Visual action "press_key" requires key.');
  }
  if (
    action === 'hotkey' &&
    (!Array.isArray(obj.modifiers) || obj.modifiers.length === 0 || typeof obj.key !== 'string' || !obj.key.trim())
  ) {
    throw new CodePilotError('AGENT', 'ACTION_REJECTED', 'Visual action "hotkey" requires modifiers and key.');
  }

  const modifiers = Array.isArray(obj.modifiers)
    ? obj.modifiers.filter(
        (m): m is 'ctrl' | 'alt' | 'shift' | 'meta' =>
          typeof m === 'string' && ['ctrl', 'alt', 'shift', 'meta'].includes(m)
      )
    : undefined;

  const rawFinalReport =
    typeof obj.finalReport === 'object' && obj.finalReport !== null
      ? (obj.finalReport as Record<string, unknown>)
      : undefined;

  const stringList = (val: unknown): string[] =>
    Array.isArray(val) ? val.filter((item): item is string => typeof item === 'string' && item.trim().length > 0) : [];

  return {
    actionId:
      typeof obj.actionId === 'string' && obj.actionId.trim()
        ? obj.actionId.trim()
        : `vact-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    taskId: typeof obj.taskId === 'string' && obj.taskId.trim() ? obj.taskId.trim() : fallbackTaskId,
    observation:
      typeof obj.observation === 'string' && obj.observation.trim()
        ? obj.observation.trim()
        : 'Observed current browser screen.',
    target:
      typeof obj.target === 'string' && obj.target.trim()
        ? obj.target.trim()
        : typeof obj.reason === 'string' && obj.reason.trim()
          ? obj.reason.trim()
          : action,
    action,
    url,
    location,
    endLocation,
    coordinateSpace:
      obj.coordinateSpace === 'screen' || obj.coordinateSpace === 'normalized' || obj.coordinateSpace === 'image'
        ? obj.coordinateSpace
        : 'image',
    text: typeof obj.text === 'string' ? obj.text : undefined,
    key: typeof obj.key === 'string' && obj.key.trim() ? obj.key.trim() : undefined,
    modifiers,
    scrollDelta:
      typeof obj.scrollDelta === 'number' && Number.isFinite(obj.scrollDelta)
        ? Math.max(100, Math.min(2400, Math.round(obj.scrollDelta)))
        : undefined,
    scrollDirection: obj.scrollDirection === 'up' || obj.scrollDirection === 'down' ? obj.scrollDirection : undefined,
    waitMs:
      typeof obj.waitMs === 'number' && Number.isFinite(obj.waitMs)
        ? Math.max(150, Math.min(15000, Math.round(obj.waitMs)))
        : undefined,
    isSensitive: Boolean(obj.isSensitive),
    isCredentialField: Boolean(obj.isCredentialField),
    credentialPromptLabel:
      typeof obj.credentialPromptLabel === 'string' && obj.credentialPromptLabel.trim()
        ? obj.credentialPromptLabel.trim()
        : undefined,
    reason:
      typeof obj.reason === 'string' && obj.reason.trim() ? obj.reason.trim() : `Perform visual ${action}.`,
    expectedResult:
      typeof obj.expectedResult === 'string' && obj.expectedResult.trim()
        ? obj.expectedResult.trim()
        : `Visual ${action} updates UI state as expected.`,
    riskLevel:
      obj.riskLevel === 'high' || obj.riskLevel === 'medium' || obj.riskLevel === 'low' ? obj.riskLevel : 'low',
    requiresApproval: typeof obj.requiresApproval === 'boolean' ? obj.requiresApproval : undefined,
    finalReport: rawFinalReport
      ? {
          objectiveCompleted: Boolean(rawFinalReport.objectiveCompleted),
          summary:
            typeof rawFinalReport.summary === 'string' ? rawFinalReport.summary : 'Task verification completed.',
          expectedResults: stringList(rawFinalReport.expectedResults),
          actualResults: stringList(rawFinalReport.actualResults),
          evidence: stringList(rawFinalReport.evidence),
          remainingGaps: stringList(rawFinalReport.remainingGaps),
        }
      : undefined,
  };
}

export function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
