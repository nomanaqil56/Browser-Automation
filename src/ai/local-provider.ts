import { DEFAULT_LOCAL_ENDPOINT } from '@/shared/constants';
import type { AIModelInfo, LocalProviderConfig } from '@/shared/types';
import {
  type AIProvider,
  type ChatCompletionOptions,
  type ChatCompletionRequest,
  type ChatCompletionResult,
  type ConnectionTestResult,
  type ProviderEndpointConfig,
  executeOpenAIChatCompletion,
  fetchOpenAIModels,
  testOpenAIConnection,
} from './provider-interface';

export class LocalAIProvider implements AIProvider {
  public readonly mode = 'local' as const;
  private readonly config: ProviderEndpointConfig;

  constructor(localConfig: LocalProviderConfig) {
    this.config = {
      mode: 'local',
      endpoint: localConfig.endpoint || DEFAULT_LOCAL_ENDPOINT,
      model: localConfig.model,
      apiKey: localConfig.apiKey,
      temperature: localConfig.temperature,
      maxTokens: localConfig.maxTokens,
      timeoutMs: localConfig.timeoutMs,
    };
  }

  async testConnection(signal?: AbortSignal): Promise<ConnectionTestResult> {
    return testOpenAIConnection(this.config, signal);
  }

  async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
    return fetchOpenAIModels(this.config, signal);
  }

  async chatCompletion(
    request: ChatCompletionRequest,
    options?: ChatCompletionOptions
  ): Promise<ChatCompletionResult> {
    return executeOpenAIChatCompletion(this.config, request, options);
  }
}
