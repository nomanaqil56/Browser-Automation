import type { AIModelInfo, AISettings, ConnectionStatusInfo } from '@/shared/types';
import { CloudAIProvider } from './cloud-provider';
import { LocalAIProvider } from './local-provider';
import type { AIProvider } from './provider-interface';
import { isVisionModelId } from './vision-capability';

export function createProviderFromSettings(aiSettings: AISettings): AIProvider {
  if (aiSettings.mode === 'cloud') {
    return new CloudAIProvider(aiSettings.cloud);
  }
  return new LocalAIProvider(aiSettings.local);
}

export class ModelManager {
  private cachedModels: AIModelInfo[] = [];
  private lastEndpoint = '';

  public async discoverModels(aiSettings: AISettings, signal?: AbortSignal): Promise<AIModelInfo[]> {
    const provider = createProviderFromSettings(aiSettings);
    const models = await provider.listModels(signal);
    this.cachedModels = models;
    this.lastEndpoint =
      aiSettings.mode === 'cloud' ? aiSettings.cloud.endpoint : aiSettings.local.endpoint;
    return models;
  }

  public getCachedModels(endpoint?: string): AIModelInfo[] {
    if (endpoint && endpoint !== this.lastEndpoint) {
      return [];
    }
    return this.cachedModels;
  }

  public selectPreferredModel(
    models: AIModelInfo[],
    configuredModel: string,
    preferVision = false
  ): string {
    if (configuredModel.trim() && models.some((m) => m.id === configuredModel.trim())) {
      return configuredModel.trim();
    }
    if (preferVision) {
      const visionMatch = models.find((m) => isVisionModelId(m.id));
      if (visionMatch) return visionMatch.id;
    }
    const coderMatch = models.find((m) => /coder|code/i.test(m.id));
    if (coderMatch) return coderMatch.id;
    return models[0]?.id ?? configuredModel.trim();
  }

  public async probeConnection(
    aiSettings: AISettings,
    signal?: AbortSignal
  ): Promise<ConnectionStatusInfo> {
    const provider = createProviderFromSettings(aiSettings);
    const endpoint =
      aiSettings.mode === 'cloud' ? aiSettings.cloud.endpoint : aiSettings.local.endpoint;
    const configuredModel =
      aiSettings.mode === 'cloud' ? aiSettings.cloud.model : aiSettings.local.model;

    const testResult = await provider.testConnection(signal);
    if (testResult.models.length > 0) {
      this.cachedModels = testResult.models;
      this.lastEndpoint = endpoint;
    }

    const activeModel =
      testResult.state === 'connected'
        ? this.selectPreferredModel(testResult.models, configuredModel)
        : configuredModel;

    return {
      state: testResult.state,
      mode: aiSettings.mode,
      endpoint,
      model: activeModel,
      availableModels: testResult.models,
      lastCheckedAt: Date.now(),
      errorMessage: testResult.state === 'connected' ? undefined : testResult.message,
    };
  }
}
