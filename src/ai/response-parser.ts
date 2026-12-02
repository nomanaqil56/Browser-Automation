import { CodePilotError } from '@/shared/errors';
import type {
  DebugResponse,
  ExplanationResponse,
  SolutionResponse,
  SupportedLanguage,
} from '@/shared/types';
import {
  validateDebugResponse,
  validateExplanationResponse,
  validateSolutionResponse,
} from '@/shared/validators';

export function stripReasoningTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function extractBalancedJsonObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      continue;
    }
    if (!inString) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          return text.slice(start, i + 1);
        }
      }
    }
  }
  return null;
}

export function extractJsonFromText(rawText: string): unknown {
  const cleaned = stripReasoningTags(rawText);

  try {
    return JSON.parse(cleaned);
  } catch {
    // Try fenced code blocks
  }

  const fencedMatches = [...cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)];
  for (const match of fencedMatches) {
    const candidate = match[1]?.trim();
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // Continue searching
    }
  }

  const balanced = extractBalancedJsonObject(cleaned);
  if (balanced) {
    try {
      return JSON.parse(balanced);
    } catch {
      // Fall through
    }
  }

  return null;
}

export function extractFirstCodeBlock(rawText: string): string | null {
  const cleaned = stripReasoningTags(rawText);
  const matches = [...cleaned.matchAll(/```[a-zA-Z0-9+#_-]*\s*\n([\s\S]*?)```/g)];
  for (const m of matches) {
    const body = m[1]?.trim();
    if (body && !body.startsWith('{')) {
      return body;
    }
  }
  return null;
}

export function parseSolutionResponse(
  rawText: string,
  expectedLanguage: SupportedLanguage
): SolutionResponse {
  const parsed = extractJsonFromText(rawText);
  if (parsed && typeof parsed === 'object') {
    try {
      return validateSolutionResponse(parsed, expectedLanguage);
    } catch {
      // Attempt controlled recovery below if code field missing or malformed
    }
  }

  // Controlled recovery: extract fenced code block and prose sections
  const recoveredCode = extractFirstCodeBlock(rawText);
  if (!recoveredCode) {
    throw new CodePilotError(
      'AI',
      'INVALID_AI_RESPONSE',
      'Could not parse structured solution JSON or extract a code block from the AI output.',
      { details: stripReasoningTags(rawText).slice(0, 300) }
    );
  }

  const cleaned = stripReasoningTags(rawText);
  const timeMatch = cleaned.match(/time\s*complexity\s*[:-]\s*([^\n.;]+)/i);
  const spaceMatch = cleaned.match(/space\s*complexity\s*[:-]\s*([^\n.;]+)/i);
  const approachText = cleaned.replace(/```[\s\S]*?```/g, '').trim();

  return validateSolutionResponse(
    {
      language: expectedLanguage,
      approach: approachText
        ? approachText.split('\n').slice(0, 4).join(' ').slice(0, 500)
        : 'Recovered solution from non-JSON model output.',
      code: recoveredCode,
      timeComplexity: timeMatch?.[1]?.trim() || 'Not specified',
      spaceComplexity: spaceMatch?.[1]?.trim() || 'Not specified',
      edgeCases: [],
      notes: ['Response recovered from unstructured text format. Review carefully before using.'],
      recoveredFromPartial: true,
    },
    expectedLanguage
  );
}

export function parseExplanationResponse(rawText: string): ExplanationResponse {
  const parsed = extractJsonFromText(rawText);
  if (parsed && typeof parsed === 'object') {
    try {
      return validateExplanationResponse(parsed);
    } catch {
      // Controlled fallback
    }
  }

  const cleaned = stripReasoningTags(rawText);
  if (!cleaned) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Explanation output was empty.');
  }

  return validateExplanationResponse({
    summary: cleaned.slice(0, 1200),
    algorithmWalkthrough: cleaned
      .split(/\n+/)
      .map((l) => l.replace(/^[-*\d.)\s]+/, '').trim())
      .filter((l) => l.length > 10)
      .slice(0, 8),
    importantVariables: [],
    functions: [],
    timeComplexity: 'See summary',
    spaceComplexity: 'See summary',
  });
}

export function parseDebugResponse(rawText: string): DebugResponse {
  const parsed = extractJsonFromText(rawText);
  if (parsed && typeof parsed === 'object') {
    try {
      return validateDebugResponse(parsed);
    } catch {
      // Controlled fallback
    }
  }

  const cleaned = stripReasoningTags(rawText);
  const recoveredCode = extractFirstCodeBlock(cleaned) ?? '';
  const explanationOnly = cleaned.replace(/```[\s\S]*?```/g, '').trim();

  if (!explanationOnly && !recoveredCode) {
    throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'Debug output was empty or invalid.');
  }

  return validateDebugResponse({
    errorType: 'unknown',
    errorExplanation: explanationOnly.slice(0, 1000) || 'Recovered debugging guidance.',
    rootCause: explanationOnly.split('\n')[0]?.slice(0, 300) || 'See explanation.',
    correctedCode: recoveredCode,
    changesExplanation: recoveredCode ? ['Recovered corrected implementation from AI output.'] : [],
  });
}
