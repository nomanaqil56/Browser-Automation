import { CodePilotError } from '@/shared/errors';
import type {
  AIModelInfo,
  AISettings,
  ConnectionStatusInfo,
} from '@/shared/types';
import { ModelManager, createProviderFromSettings } from './model-manager';
import { assessVisionCapability, hasMultimodalImageContent } from './vision-capability';
import type {
  ChatCompletionMessage,
  ChatCompletionOptions,
  ChatCompletionResult,
} from './provider-interface';

export class AIClient {
  private readonly modelManager = new ModelManager();
  private readonly inflightRequests = new Map<string, AbortController>();

  public async testConnection(
    aiSettings: AISettings,
    signal?: AbortSignal
  ): Promise<ConnectionStatusInfo> {
    return this.modelManager.probeConnection(aiSettings, signal);
  }

  public async listModels(
    aiSettings: AISettings,
    signal?: AbortSignal
  ): Promise<AIModelInfo[]> {
    return this.modelManager.discoverModels(aiSettings, signal);
  }

  public async complete(params: {
    requestId: string;
    aiSettings: AISettings;
    messages: ChatCompletionMessage[];
    stream?: boolean;
    onDelta?: (delta: string, accumulated: string) => void;
    signal?: AbortSignal;
  }): Promise<ChatCompletionResult> {
    const existing = this.inflightRequests.get(params.requestId);
    if (existing) {
      existing.abort();
    }

    const controller = new AbortController();
    this.inflightRequests.set(params.requestId, controller);

    const onExternalAbort = () => controller.abort(params.signal?.reason);
    if (params.signal) {
      if (params.signal.aborted) {
        controller.abort(params.signal.reason);
      } else {
        params.signal.addEventListener('abort', onExternalAbort, { once: true });
      }
    }

    const activeConfig =
      params.aiSettings.mode === 'cloud' ? params.aiSettings.cloud : params.aiSettings.local;

    if (hasMultimodalImageContent(params.messages)) {
      const visionInfo = assessVisionCapability(
        params.aiSettings,
        this.modelManager.getCachedModels(activeConfig.endpoint)
      );
      if (!visionInfo.supportsVision) {
        throw new CodePilotError('AI', 'VISION_UNSUPPORTED', visionInfo.reason, {
          details: visionInfo.recommendedModel
            ? `Recommended vision model: ${visionInfo.recommendedModel}`
            : undefined,
          recoverable: true,
        });
      }
    }

    const provider = createProviderFromSettings(params.aiSettings);

    try {
      const options: ChatCompletionOptions = {
        signal: controller.signal,
        onDelta: params.onDelta,
      };
      return await provider.chatCompletion(
        {
          model: activeConfig.model,
          messages: params.messages,
          temperature: activeConfig.temperature,
          maxTokens: activeConfig.maxTokens,
          stream: params.stream,
        },
        options
      );
    } finally {
      params.signal?.removeEventListener('abort', onExternalAbort);
      if (this.inflightRequests.get(params.requestId) === controller) {
        this.inflightRequests.delete(params.requestId);
      }
    }
  }

  public cancelRequest(requestId: string): boolean {
    const controller = this.inflightRequests.get(requestId);
    if (!controller) return false;
    controller.abort(new DOMException('Cancelled by user', 'AbortError'));
    this.inflightRequests.delete(requestId);
    return true;
  }

  public cancelAll(): void {
    for (const controller of this.inflightRequests.values()) {
      controller.abort(new DOMException('Cancelled', 'AbortError'));
    }
    this.inflightRequests.clear();
  }
}
