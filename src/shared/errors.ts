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
    case 'UNSUPPORTED_WEBSITE':
      return 'This webpage is not currently supported or no coding problem was detected.';
    case 'EDITOR_NOT_DETECTED':
      return 'No supported code editor was detected on the current page. You can still edit and copy code in the Code Workspace.';
    case 'EDITOR_RESTRICTED':
      return serialized.message || 'Direct editor insertion is restricted on this page. Copy code manually if permitted.';
    case 'PROBLEM_INCOMPLETE':
      return serialized.message || 'Extracted problem details are incomplete. Review or edit them manually before generating a solution.';
    default:
      return serialized.message;
  }
}
