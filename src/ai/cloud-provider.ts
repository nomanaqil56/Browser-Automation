import { CodePilotError } from '@/shared/errors';
import type { AIModelInfo, CloudProviderConfig } from '@/shared/types';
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

export class CloudAIProvider implements AIProvider {
  public readonly mode = 'cloud' as const;
  private readonly config: ProviderEndpointConfig;

  constructor(cloudConfig: CloudProviderConfig) {
    const extraHeaders: Record<string, string> = {};
    if (cloudConfig.preset === 'openrouter') {
      extraHeaders['X-Title'] = 'Browser-Automation';
    }
    this.config = {
      mode: 'cloud',
      endpoint: cloudConfig.endpoint,
      model: cloudConfig.model,
      apiKey: cloudConfig.apiKey,
      temperature: cloudConfig.temperature,
      maxTokens: cloudConfig.maxTokens,
      timeoutMs: cloudConfig.timeoutMs,
      extraHeaders,
    };
  }

  private assertApiKey(): void {
    if (!this.config.apiKey.trim()) {
      throw new CodePilotError(
        'AI',
        'AUTH_FAILED',
        'No API key configured for the selected cloud provider. Enter your API key in Settings.'
      );
    }
  }

  async testConnection(signal?: AbortSignal): Promise<ConnectionTestResult> {
    if (!this.config.apiKey.trim()) {
      return {
        state: 'auth_failed',
        models: [],
        message: 'Cloud provider API key is missing. Add your API key in Settings.',
      };
    }
    return testOpenAIConnection(this.config, signal);
  }

  async listModels(signal?: AbortSignal): Promise<AIModelInfo[]> {
    this.assertApiKey();
    return fetchOpenAIModels(this.config, signal);
  }

  async chatCompletion(
    request: ChatCompletionRequest,
    options?: ChatCompletionOptions
  ): Promise<ChatCompletionResult> {
    this.assertApiKey();
    return executeOpenAIChatCompletion(this.config, request, options);
  }
}
