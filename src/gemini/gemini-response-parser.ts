import { extractJsonFromText } from '@/ai/response-parser';
import { CodePilotError } from '@/shared/errors';
import type { ExecutionPlan, ProposedAction } from '@/shared/types';
import { validateExecutionPlan, validateProposedAction } from '@/shared/validators';

export interface ObjectiveVerificationResult {
  objectiveCompleted: boolean;
  summary: string;
  remainingGaps: string[];
}

export function parsePlanFromGeminiResponse(rawText: string, fallbackObjective: string): ExecutionPlan {
  const parsed = extractJsonFromText(rawText);
  if (!parsed || typeof parsed !== 'object') {
    throw new CodePilotError(
      'AI',
      'INVALID_AI_RESPONSE',
      'Gemini did not return a valid JSON execution plan.',
      { details: rawText.slice(0, 300) }
    );
  }
  return validateExecutionPlan(parsed, fallbackObjective);
}

export function parseActionFromGeminiResponse(rawText: string, fallbackTaskId: string): ProposedAction {
  const parsed = extractJsonFromText(rawText);
  if (!parsed || typeof parsed !== 'object') {
    throw new CodePilotError(
      'AI',
      'INVALID_AI_RESPONSE',
      'Gemini did not return a valid JSON proposed action.',
      { details: rawText.slice(0, 300) }
    );
  }
  return validateProposedAction(parsed, fallbackTaskId);
}

export function parseVerificationFromGeminiResponse(rawText: string): ObjectiveVerificationResult {
  const parsed = extractJsonFromText(rawText);
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    const objectiveCompleted = obj.objectiveCompleted === true;
    const summary =
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim()
        : objectiveCompleted
          ? 'Objective verified complete.'
          : 'Objective appears incomplete.';
    const remainingGaps = Array.isArray(obj.remainingGaps)
      ? obj.remainingGaps.filter((g): g is string => typeof g === 'string' && g.trim().length > 0)
      : [];
    return {
      objectiveCompleted,
      summary,
      remainingGaps,
    };
  }

  throw new CodePilotError(
    'AI',
    'INVALID_AI_RESPONSE',
    'Gemini did not return a valid JSON verification payload.',
    { details: rawText.slice(0, 300) }
  );
}
