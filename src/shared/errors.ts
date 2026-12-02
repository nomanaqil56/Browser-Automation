import type { ErrorCategory, SerializedAppError } from './types';

export class CodePilotError extends Error {
  public readonly category: ErrorCategory;
  public readonly code: string;
  public readonly details?: string;
  public readonly recoverable: boolean;

  constructor(
    category: ErrorCategory,
    code: string,
    message: string,
    options?: { details?: string; recoverable?: boolean; cause?: unknown }
  ) {
    super(message, options?.cause ? { cause: options.cause } : undefined);
    this.name = 'CodePilotError';
    this.category = category;
    this.code = code;
    this.details = options?.details;
    this.recoverable = options?.recoverable ?? true;
  }

  toJSON(): SerializedAppError {
    return {
      category: this.category,
      code: this.code,
      message: this.message,
      details: this.details,
      recoverable: this.recoverable,
    };
  }
}

export class AgentError extends CodePilotError {
  constructor(
    category: ErrorCategory,
    code: string,
    message: string,
    options?: { details?: string; recoverable?: boolean; cause?: unknown }
  ) {
    super(category, code, message, options);
    this.name = 'AgentError';
  }
}

export function serializeError(err: unknown, fallbackCategory: ErrorCategory = 'VALIDATION'): SerializedAppError {
  if (err instanceof CodePilotError) {
    return err.toJSON();
  }
  if (isSerializedAppError(err)) {
    return err;
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return {
      category: 'AI',
      code: 'REQUEST_CANCELLED',
      message: 'The request was cancelled or timed out.',
      recoverable: true,
    };
  }
  if (err instanceof Error) {
    return {
      category: fallbackCategory,
      code: 'UNEXPECTED_ERROR',
      message: err.message || 'An unexpected error occurred.',
      details: err.stack,
      recoverable: true,
    };
  }
  return {
    category: fallbackCategory,
    code: 'UNKNOWN_ERROR',
    message: typeof err === 'string' ? err : 'An unknown error occurred.',
    recoverable: true,
  };
}

export function isSerializedAppError(value: unknown): value is SerializedAppError {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.category === 'string' &&
    typeof candidate.code === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.recoverable === 'boolean'
  );
}

export function formatUserFriendlyError(err: SerializedAppError | unknown): string {
  const serialized = serializeError(err);
  switch (serialized.code) {
    case 'GEMINI_TAB_NOT_FOUND':
      return 'No open Gemini tab (https://gemini.google.com) was found. Open Gemini and sign in to your Google account.';
    case 'GEMINI_AUTH_REQUIRED':
    case 'GEMINI_AUTH_EXPIRED':
      return 'Your Gemini browser session is not signed in or has expired. Sign in directly in the Gemini tab and reconnect.';
    case 'GEMINI_UI_CHANGED':
      return serialized.message || 'Gemini web interface selectors did not match the expected elements. Please check the Gemini tab.';
    case 'GEMINI_CAPTCHA_BLOCKED':
      return 'Gemini displayed a verification or CAPTCHA prompt. Complete it manually in the Gemini tab before resuming.';
    case 'GEMINI_RATE_LIMITED':
      return 'Gemini reported a rate or usage limit. Wait a moment before retrying.';
    case 'GEMINI_TIMEOUT':
      return 'Gemini took too long to finish generating a response. Check the Gemini tab and retry.';
    case 'LOCAL_SERVER_UNAVAILABLE':
      return 'Local AI server is unreachable. Make sure LM Studio is running with the local server started on the configured port.';
    case 'AUTH_FAILED':
      return 'AI provider authentication failed. Check your API key in Settings.';
    case 'MODEL_UNAVAILABLE':
      return serialized.message || 'The selected AI model is unavailable or not loaded.';
    case 'API_TIMEOUT':
      return 'The AI request timed out. Try increasing the timeout in Settings or using a shorter prompt.';
    case 'CONTEXT_LENGTH_EXCEEDED':
      return 'The prompt exceeded the model context length. Start a new conversation or shorten the code/error snippet.';
    case 'INVALID_AI_RESPONSE':
      return `The AI returned an invalid or incomplete response. ${serialized.details ?? ''}`.trim();
    case 'CONTENT_SCRIPT_UNAVAILABLE':
      return 'Could not connect to the active page. Refresh the page or grant site access in Browser Settings.';
    case 'PERMISSION_DENIED':
      return serialized.message || 'Site permission is required to inspect or control this webpage.';
    case 'UNSUPPORTED_WEBSITE':
      return 'This webpage is restricted or cannot be inspected by browser extensions.';
    case 'EDITOR_NOT_DETECTED':
      return 'No supported code editor was detected on the current page. You can still edit and copy code in the Code Workspace.';
    case 'EDITOR_RESTRICTED':
      return serialized.message || 'Direct editor insertion is restricted on this page. Copy code manually if permitted.';
    case 'ASSESSMENT_RESTRICTED':
      return serialized.message || 'This page appears to be a graded or restricted assessment. Automatic submission and restricted code insertion are blocked.';
    case 'LOOP_DETECTED':
      return serialized.message || 'Execution paused because a repeated action loop was detected.';
    case 'LIMIT_EXCEEDED':
      return serialized.message || 'Execution stopped because a configured safety limit was reached.';
    case 'ELEMENT_NOT_FOUND':
      return serialized.message || 'The target element could not be located on the page.';
    case 'ORIGIN_BLOCKED':
      return serialized.message || 'Navigation or action on this origin is blocked by agent.md safety rules.';
    case 'PROBLEM_INCOMPLETE':
      return serialized.message || 'Extracted problem details are incomplete. Review or edit them manually before generating a solution.';
    default:
      return serialized.message;
  }
}
