import { LANGUAGE_ALIASES, SUPPORTED_LANGUAGES } from './constants';
import { CodePilotError } from './errors';
import type {
  DebugResponse,
  ExplanationResponse,
  ExtensionMessage,
  ExtractedProblem,
  InsertCodePayload,
  MessageType,
  SolutionResponse,
  SupportedLanguage,
} from './types';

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
  'CONNECTION_STATUS',
  'GET_PAGE_CONTEXT',
  'INJECT_CONTENT_SCRIPT',
  'PING',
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

export function isValidHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}
