import type { AIModelInfo, AISettings, VisionCapabilityInfo } from '@/shared/types';
import type { ChatContentPart } from './provider-interface';

const VISION_MODEL_PATTERNS: readonly RegExp[] = [
  /gemini-(1\.5|2(\.\d+)?|3(\.\d+)?|pro-vision|flash|pro)/i,
  /gemma-3/i,
  /learnlm/i,
  /gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|gpt-4-vision|chatgpt-4o|gpt-5/i,
  /\bo[134](?:-mini|-pro)?\b/i,
  /claude-(3|sonnet-4|opus-4|haiku-4)/i,
  /qwen\d*(?:\.\d+)?-?vl|qvq/i,
  /llama-3\.2.*vision|llama-4/i,
  /pixtral|mistral-small-3/i,
  /internvl|llava|minicpm-v|ui-tars|os-atlas|cogagent|deepseek-vl|phi-3\.5-vision|phi-4-multimodal|molmo|smolvlm/i,
  /(?:^|[-_/])vl(?:[-_/]|$)|vision/i,
];

const TEXT_ONLY_EXPLICIT_PATTERNS: readonly RegExp[] = [
  /qwen[\d.]+-coder/i,
  /deepseek-coder|starcoder|codellama/i,
  /llama-3\.[013]/i,
  /mistral-7b|mixtral-8x/i,
  /phi-3-(?:mini|medium|small)-/i,
  /embedding|rerank|whisper|tts/i,
];

export function isVisionModelId(modelId: string): boolean {
  const normalized = modelId.trim();
  if (!normalized) return false;
  if (VISION_MODEL_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return true;
  }
  if (TEXT_ONLY_EXPLICIT_PATTERNS.some((pattern) => pattern.test(normalized))) {
    return false;
  }
  return false;
}

export function findRecommendedVisionModel(models: AIModelInfo[]): string | undefined {
  const match = models.find((model) => isVisionModelId(model.id));
  return match?.id;
}

export function assessVisionCapability(
  aiSettings: AISettings,
  discoveredModels: AIModelInfo[] = []
): VisionCapabilityInfo {
  if (aiSettings.mode === 'gemini_web') {
    return {
      supportsVision: true,
      mode: 'gemini_web',
      model: 'gemini-web-session',
      reason:
        'Gemini Web session supports multimodal prompts via screenshot attachment when the web composer accepts image paste.',
    };
  }

  const activeConfig = aiSettings.mode === 'cloud' ? aiSettings.cloud : aiSettings.local;
  const configuredModel = activeConfig.model.trim();
  const discoveredVlm = findRecommendedVisionModel(discoveredModels);

  if (!configuredModel) {
    if (discoveredVlm) {
      return {
        supportsVision: true,
        mode: aiSettings.mode,
        model: discoveredVlm,
        reason: `Auto-selected vision-capable model "${discoveredVlm}" from provider model list.`,
      };
    }

    return {
      supportsVision: false,
      mode: aiSettings.mode,
      model: '',
      reason:
        aiSettings.mode === 'local'
          ? 'No vision-capable model is configured or loaded in LM Studio. Load a local VLM (e.g., Qwen2.5-VL) or configure Google Gemini API / OpenAI Vision.'
          : 'No cloud model is configured. Select Google Gemini API (gemini-2.5-flash) or OpenAI (gpt-4o-mini).',
      recommendedModel:
        aiSettings.mode === 'cloud'
          ? aiSettings.cloud.preset === 'google_gemini'
            ? 'gemini-2.5-flash'
            : 'gpt-4o-mini'
          : 'qwen2.5-vl-7b-instruct',
    };
  }

  if (isVisionModelId(configuredModel)) {
    return {
      supportsVision: true,
      mode: aiSettings.mode,
      model: configuredModel,
      reason: `Configured model "${configuredModel}" supports multimodal image + text vision input.`,
    };
  }

  return {
    supportsVision: false,
    mode: aiSettings.mode,
    model: configuredModel,
    reason: `Model "${configuredModel}" appears to be text-only and cannot directly inspect screenshots for visual computer use. ${
      discoveredVlm
        ? `Switch to detected VLM "${discoveredVlm}", or use Google Gemini API / OpenAI Vision.`
        : 'Switch to a vision-capable model (e.g., gemini-2.5-flash, gpt-4o-mini, or Qwen2.5-VL in LM Studio).'
    }`,
    recommendedModel:
      discoveredVlm ??
      (aiSettings.mode === 'cloud'
        ? aiSettings.cloud.preset === 'google_gemini'
          ? 'gemini-2.5-flash'
          : 'gpt-4o-mini'
        : 'qwen2.5-vl-7b-instruct'),
  };
}

export function hasMultimodalImageContent(
  messages: Array<{ content: string | ChatContentPart[] }>
): boolean {
  return messages.some(
    (msg) =>
      Array.isArray(msg.content) &&
      msg.content.some((part) => part.type === 'image_url' && Boolean(part.image_url?.url))
  );
}

export function extractTextFromMessageContent(content: string | ChatContentPart[]): string {
  if (typeof content === 'string') return content;
  return content
    .filter((part): part is Extract<ChatContentPart, { type: 'text' }> => part.type === 'text')
    .map((part) => part.text)
    .join('\n');
}
