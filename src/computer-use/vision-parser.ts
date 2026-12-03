import { CodePilotError } from '@/shared/errors';
import { validateVisualProposedAction } from '@/shared/validators';
import type { VisualProposedAction } from '@/shared/types';

function extractJsonObjectString(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced?.[1]?.trim() ?? trimmed;

  const firstBrace = candidate.indexOf('{');
  if (firstBrace < 0) {
    throw new CodePilotError(
      'AI',
      'INVALID_AI_RESPONSE',
      'Vision model response did not contain a JSON object.',
      { details: trimmed.slice(0, 300), recoverable: true }
    );
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = firstBrace; i < candidate.length; i += 1) {
    const ch = candidate[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return candidate.slice(firstBrace, i + 1);
      }
    }
  }

  throw new CodePilotError(
    'AI',
    'INVALID_AI_RESPONSE',
    'Vision model returned truncated JSON output.',
    { details: trimmed.slice(0, 300), recoverable: true }
  );
}

export function parseVisualActionResponse(
  rawText: string,
  fallbackTaskId = 'task-001'
): VisualProposedAction {
  const jsonStr = extractJsonObjectString(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Failed to parse Vision JSON response.', {
      details: err instanceof Error ? err.message : String(err),
      cause: err,
      recoverable: true,
    });
  }
  return validateVisualProposedAction(parsed, fallbackTaskId);
}

export interface ParsedVisualVerification {
  objectiveCompleted: boolean;
  summary: string;
  expectedResults: string[];
  actualResults: string[];
  evidence: string[];
  remainingGaps: string[];
}

export function parseVisualVerificationResponse(rawText: string): ParsedVisualVerification {
  const jsonStr = extractJsonObjectString(rawText);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    throw new CodePilotError(
      'AI',
      'INVALID_AI_RESPONSE',
      'Failed to parse Vision verification JSON.',
      {
        details: err instanceof Error ? err.message : String(err),
        cause: err,
        recoverable: true,
      }
    );
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Verification payload must be an object.');
  }
  const obj = parsed as Record<string, unknown>;
  const listOfStrings = (value: unknown): string[] =>
    Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      : [];

  const remainingGaps = listOfStrings(obj.remainingGaps);
  const rawCompleted = Boolean(obj.objectiveCompleted);
  const objectiveCompleted = rawCompleted && remainingGaps.length === 0;

  return {
    objectiveCompleted,
    summary:
      typeof obj.summary === 'string' && obj.summary.trim()
        ? obj.summary.trim()
        : objectiveCompleted
          ? 'Objective verified on screen.'
          : 'Visual verification found remaining gaps.',
    expectedResults: listOfStrings(obj.expectedResults),
    actualResults: listOfStrings(obj.actualResults),
    evidence: listOfStrings(obj.evidence),
    remainingGaps,
  };
}
