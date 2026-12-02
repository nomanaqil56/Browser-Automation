import type { AIClient } from '@/ai/ai-client';
import { buildSolutionMessages } from '@/ai/prompts/coding-prompts';
import { parseSolutionResponse } from '@/ai/response-parser';
import type {
  AISettings,
  AIUsageInfo,
  ExtractedProblem,
  SolutionResponse,
  SupportedLanguage,
} from '@/shared/types';
import { validateExtractedProblem } from '@/shared/validators';

export interface GenerateSolutionParams {
  requestId: string;
  aiClient: AIClient;
  aiSettings: AISettings;
  problem: ExtractedProblem;
  language: SupportedLanguage;
  extraInstructions?: string;
  stream?: boolean;
  onDelta?: (delta: string, accumulated: string) => void;
  signal?: AbortSignal;
}

export interface GenerateSolutionResult {
  solution: SolutionResponse;
  rawText: string;
  model: string;
  usage?: AIUsageInfo;
}

export async function generateSolution(params: GenerateSolutionParams): Promise<GenerateSolutionResult> {
  const validatedProblem = validateExtractedProblem(params.problem);
  const messages = buildSolutionMessages(validatedProblem, params.language, params.extraInstructions);

  const completion = await params.aiClient.complete({
    requestId: params.requestId,
    aiSettings: params.aiSettings,
    messages,
    stream: params.stream,
    onDelta: params.onDelta,
    signal: params.signal,
  });

  const solution = parseSolutionResponse(completion.content, params.language);

  return {
    solution,
    rawText: completion.content,
    model: completion.model,
    usage: completion.usage,
  };
}
