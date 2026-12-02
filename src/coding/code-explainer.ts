import type { AIClient } from '@/ai/ai-client';
import { buildExplanationMessages } from '@/ai/prompts/coding-prompts';
import { parseExplanationResponse } from '@/ai/response-parser';
import { CodePilotError } from '@/shared/errors';
import type {
  AISettings,
  AIUsageInfo,
  ExplanationResponse,
  ExtractedProblem,
  SupportedLanguage,
} from '@/shared/types';

export interface ExplainCodeParams {
  requestId: string;
  aiClient: AIClient;
  aiSettings: AISettings;
  code: string;
  language: SupportedLanguage;
  problem?: ExtractedProblem | null;
  includeEdgeCases?: boolean;
  stream?: boolean;
  onDelta?: (delta: string, accumulated: string) => void;
  signal?: AbortSignal;
}

export interface ExplainCodeResult {
  explanation: ExplanationResponse;
  rawText: string;
  model: string;
  usage?: AIUsageInfo;
}

export async function explainCode(params: ExplainCodeParams): Promise<ExplainCodeResult> {
  if (!params.code.trim()) {
    throw new CodePilotError(
      'VALIDATION',
      'EMPTY_CODE',
      'No code is available to explain. Generate a solution or paste/read code from the editor first.'
    );
  }

  const messages = buildExplanationMessages({
    code: params.code,
    language: params.language,
    problem: params.problem,
    includeEdgeCases: params.includeEdgeCases,
  });

  const completion = await params.aiClient.complete({
    requestId: params.requestId,
    aiSettings: params.aiSettings,
    messages,
    stream: params.stream,
    onDelta: params.onDelta,
    signal: params.signal,
  });

  const explanation = parseExplanationResponse(completion.content);

  return {
    explanation,
    rawText: completion.content,
    model: completion.model,
    usage: completion.usage,
  };
}
