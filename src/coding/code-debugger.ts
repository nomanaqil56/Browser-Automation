import type { AIClient } from '@/ai/ai-client';
import { buildDebugMessages } from '@/ai/prompts/coding-prompts';
import { parseDebugResponse } from '@/ai/response-parser';
import { CodePilotError } from '@/shared/errors';
import type {
  AISettings,
  AIUsageInfo,
  DebugResponse,
  ExtractedProblem,
  SupportedLanguage,
} from '@/shared/types';

export interface DebugCodeParams {
  requestId: string;
  aiClient: AIClient;
  aiSettings: AISettings;
  code: string;
  language: SupportedLanguage;
  problem?: ExtractedProblem | null;
  compilerOutput?: string;
  runtimeErrors?: string;
  expectedOutput?: string;
  actualOutput?: string;
  stream?: boolean;
  onDelta?: (delta: string, accumulated: string) => void;
  signal?: AbortSignal;
}

export interface DebugCodeResult {
  debug: DebugResponse;
  rawText: string;
  model: string;
  usage?: AIUsageInfo;
}

export async function debugCode(params: DebugCodeParams): Promise<DebugCodeResult> {
  if (!params.code.trim()) {
    throw new CodePilotError(
      'VALIDATION',
      'EMPTY_CODE',
      'No source code provided to debug. Read code from the page editor or enter it in the Code Workspace.'
    );
  }

  const messages = buildDebugMessages({
    code: params.code,
    language: params.language,
    problem: params.problem,
    compilerOutput: params.compilerOutput,
    runtimeErrors: params.runtimeErrors,
    expectedOutput: params.expectedOutput,
    actualOutput: params.actualOutput,
  });

  const completion = await params.aiClient.complete({
    requestId: params.requestId,
    aiSettings: params.aiSettings,
    messages,
    stream: params.stream,
    onDelta: params.onDelta,
    signal: params.signal,
  });

  const debug = parseDebugResponse(completion.content);

  return {
    debug,
    rawText: completion.content,
    model: completion.model,
    usage: completion.usage,
  };
}
