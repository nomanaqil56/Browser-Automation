import { serializeError } from '@/shared/errors';
import type { AgentInstructions, SerializedAppError } from '@/shared/types';

export type FailureKind =
  | 'element_not_found'
  | 'gemini_timeout'
  | 'gemini_auth'
  | 'gemini_captcha'
  | 'gemini_rate_limit'
  | 'gemini_ui_changed'
  | 'navigation_failure'
  | 'partial_action'
  | 'permission_denied'
  | 'assessment_restricted'
  | 'invalid_ai_output'
  | 'cancelled'
  | 'unexpected';

export interface RecoveryPlan {
  kind: FailureKind;
  recoverable: boolean;
  shouldEscalateToUser: boolean;
  backoffMs: number;
  feedbackForReasoning: string;
  userMessage: string;
}

export function classifyFailure(err: unknown): { kind: FailureKind; serialized: SerializedAppError } {
  const serialized = serializeError(err, 'AGENT');
  switch (serialized.code) {
    case 'ELEMENT_NOT_FOUND':
    case 'ELEMENT_NOT_INTERACTABLE':
    case 'ELEMENT_NOT_EDITABLE':
    case 'ELEMENT_AMBIGUOUS':
      return { kind: 'element_not_found', serialized };
    case 'GEMINI_TIMEOUT':
    case 'GEMINI_INCOMPLETE_RESPONSE':
    case 'API_TIMEOUT':
      return { kind: 'gemini_timeout', serialized };
    case 'GEMINI_TAB_NOT_FOUND':
    case 'GEMINI_AUTH_REQUIRED':
    case 'GEMINI_AUTH_EXPIRED':
    case 'AUTH_FAILED':
      return { kind: 'gemini_auth', serialized };
    case 'GEMINI_CAPTCHA_BLOCKED':
      return { kind: 'gemini_captcha', serialized };
    case 'GEMINI_RATE_LIMITED':
      return { kind: 'gemini_rate_limit', serialized };
    case 'GEMINI_UI_CHANGED':
      return { kind: 'gemini_ui_changed', serialized };
    case 'NAVIGATION_TIMEOUT':
    case 'TAB_UNAVAILABLE':
      return { kind: 'navigation_failure', serialized };
    case 'PERMISSION_DENIED':
    case 'ORIGIN_BLOCKED':
      return { kind: 'permission_denied', serialized };
    case 'ASSESSMENT_RESTRICTED':
    case 'EDITOR_RESTRICTED':
      return { kind: 'assessment_restricted', serialized };
    case 'INVALID_AI_RESPONSE':
    case 'INVALID_PLAN':
    case 'ACTION_REJECTED':
      return { kind: 'invalid_ai_output', serialized };
    case 'REQUEST_CANCELLED':
      return { kind: 'cancelled', serialized };
    default:
      return { kind: 'unexpected', serialized };
  }
}

export function buildRecoveryPlan(params: {
  err: unknown;
  attemptCount: number;
  instructions: AgentInstructions;
}): RecoveryPlan {
  const { kind, serialized } = classifyFailure(params.err);
  const maxRetries = params.instructions.errorRecoveryPolicies.maxActionRetries;

  if (kind === 'cancelled') {
    return {
      kind,
      recoverable: false,
      shouldEscalateToUser: false,
      backoffMs: 0,
      feedbackForReasoning: '',
      userMessage: 'Execution cancelled.',
    };
  }

  if (kind === 'gemini_auth' || kind === 'gemini_captcha' || kind === 'gemini_ui_changed') {
    return {
      kind,
      recoverable: false,
      shouldEscalateToUser: true,
      backoffMs: 0,
      feedbackForReasoning: serialized.message,
      userMessage: serialized.message,
    };
  }

  if (kind === 'permission_denied' || kind === 'assessment_restricted') {
    return {
      kind,
      recoverable: false,
      shouldEscalateToUser: true,
      backoffMs: 0,
      feedbackForReasoning: serialized.message,
      userMessage: serialized.message,
    };
  }

  if (params.attemptCount >= maxRetries) {
    return {
      kind,
      recoverable: false,
      shouldEscalateToUser: true,
      backoffMs: 0,
      feedbackForReasoning: `Exceeded max retries (${maxRetries}): ${serialized.message}`,
      userMessage: `Paused after ${params.attemptCount} attempts: ${serialized.message}`,
    };
  }

  const backoffMs = Math.min(8000, 800 * Math.pow(2, Math.max(0, params.attemptCount - 1)));

  switch (kind) {
    case 'element_not_found':
      return {
        kind,
        recoverable: true,
        shouldEscalateToUser: false,
        backoffMs,
        feedbackForReasoning: `Previous element lookup failed (${serialized.message}). Reinspect the interactive elements catalog and choose an alternative semantic locator (accessibleName, label, role, or text), scroll to reveal hidden elements, or report ask_user if missing.`,
        userMessage: 'Element not found; reinspecting DOM and selecting alternative locator.',
      };
    case 'gemini_timeout':
    case 'gemini_rate_limit':
      return {
        kind,
        recoverable: true,
        shouldEscalateToUser: false,
        backoffMs: kind === 'gemini_rate_limit' ? Math.max(4000, backoffMs) : backoffMs,
        feedbackForReasoning: `Reasoning call interrupted (${serialized.message}). Retry with concise state.`,
        userMessage: 'Gemini connection delayed; checking status and retrying within limits.',
      };
    case 'navigation_failure':
      return {
        kind,
        recoverable: true,
        shouldEscalateToUser: false,
        backoffMs,
        feedbackForReasoning: `Navigation error (${serialized.message}). Verify current URL and recover expected target page without repeating consequential submissions.`,
        userMessage: 'Navigation interrupted; verifying current URL and recovering safely.',
      };
    case 'invalid_ai_output':
      return {
        kind,
        recoverable: true,
        shouldEscalateToUser: false,
        backoffMs: 400,
        feedbackForReasoning: `Previous AI response did not validate (${serialized.message}). Return strictly valid JSON matching the exact schema.`,
        userMessage: 'AI output validation failed; requesting corrected structured JSON.',
      };
    default:
      return {
        kind,
        recoverable: true,
        shouldEscalateToUser: false,
        backoffMs,
        feedbackForReasoning: `Previous step failed (${serialized.message}). Inspect current page state carefully to verify whether it partially succeeded before retrying.`,
        userMessage: `Recovering from step error: ${serialized.message}`,
      };
  }
}
