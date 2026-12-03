import { CodePilotError } from '@/shared/errors';
import type { AIModelInfo, AIProviderMode, AIUsageInfo, ConnectionState } from '@/shared/types';
import { isValidHttpUrl } from '@/shared/validators';

export interface ChatTextPart {
  type: 'text';
  text: string;
}

export interface ChatImageUrlPart {
  type: 'image_url';
  image_url: {
    url: string;
    detail?: 'low' | 'high' | 'auto';
  };
}

export type ChatContentPart = ChatTextPart | ChatImageUrlPart;

export interface ChatCompletionMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatContentPart[];
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatCompletionMessage[];
  temperature: number;
  maxTokens: number;
  stream?: boolean;
}

export interface ChatCompletionOptions {
  signal?: AbortSignal;
  onDelta?: (delta: string, accumulated: string) => void;
}

export interface ChatCompletionResult {
  content: string;
  model: string;
  usage?: AIUsageInfo;
  finishReason?: string;
}

export interface ConnectionTestResult {
  state: ConnectionState;
  models: AIModelInfo[];
  message: string;
}

export interface ProviderEndpointConfig {
  mode: AIProviderMode;
  endpoint: string;
  model: string;
  apiKey: string;
  temperature: number;
  maxTokens: number;
  timeoutMs: number;
  extraHeaders?: Record<string, string>;
}

export interface AIProvider {
  readonly mode: AIProviderMode;
  testConnection(signal?: AbortSignal): Promise<ConnectionTestResult>;
  listModels(signal?: AbortSignal): Promise<AIModelInfo[]>;
  chatCompletion(
    request: ChatCompletionRequest,
    options?: ChatCompletionOptions
  ): Promise<ChatCompletionResult>;
}

export function normalizeBaseUrl(endpoint: string): string {
  const trimmed = endpoint.trim().replace(/\/+$/, '');
  if (!trimmed || !isValidHttpUrl(trimmed)) {
    throw new CodePilotError(
      'AI',
      'INVALID_ENDPOINT',
      `Invalid AI endpoint URL: "${endpoint || '(empty)'}". Expected an http:// or https:// URL.`
    );
  }
  return trimmed;
}

function createHeaders(apiKey: string, extraHeaders?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...extraHeaders,
  };
  if (apiKey.trim()) {
    headers.Authorization = `Bearer ${apiKey.trim()}`;
  }
  return headers;
}

function createTimeoutController(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
  didTimeout: () => boolean;
} {
  const controller = new AbortController();
  let timedOut = false;

  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new DOMException('Request timed out', 'TimeoutError'));
  }, Math.max(1000, timeoutMs));

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

function mapHttpError(
  status: number,
  bodyText: string,
  mode: AIProviderMode
): CodePilotError {
  let detailMessage = bodyText.trim();
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string } | string; message?: string };
    if (typeof parsed.error === 'string') detailMessage = parsed.error;
    else if (parsed.error && typeof parsed.error.message === 'string') detailMessage = parsed.error.message;
    else if (typeof parsed.message === 'string') detailMessage = parsed.message;
  } catch {
    // Keep raw text snippet
  }

  const lower = detailMessage.toLowerCase();
  if (status === 401 || status === 403) {
    return new CodePilotError('AI', 'AUTH_FAILED', 'Authentication failed (HTTP ' + status + ').', {
      details: detailMessage,
    });
  }
  if (
    lower.includes('context length') ||
    lower.includes('context window') ||
    lower.includes('maximum context') ||
    lower.includes('too many tokens')
  ) {
    return new CodePilotError('AI', 'CONTEXT_LENGTH_EXCEEDED', 'Input exceeded the model context limit.', {
      details: detailMessage,
    });
  }
  if (status === 404 || lower.includes('model') && (lower.includes('not found') || lower.includes('unavailable'))) {
    return new CodePilotError('AI', 'MODEL_UNAVAILABLE', detailMessage || 'Selected model is unavailable.', {
      details: detailMessage,
    });
  }
  return new CodePilotError(
    'AI',
    'AI_REQUEST_FAILED',
    `${mode === 'local' ? 'Local' : 'Cloud'} AI request failed (HTTP ${status}): ${detailMessage || 'Unknown error'}`,
    { details: detailMessage }
  );
}

function mapTransportError(err: unknown, mode: AIProviderMode, didTimeout: boolean): CodePilotError {
  if (err instanceof CodePilotError) return err;
  if (didTimeout) {
    return new CodePilotError('AI', 'API_TIMEOUT', 'The AI request timed out.');
  }
  if (err instanceof DOMException && err.name === 'AbortError') {
    return new CodePilotError('AI', 'REQUEST_CANCELLED', 'The AI request was cancelled.');
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (mode === 'local') {
    return new CodePilotError(
      'AI',
      'LOCAL_SERVER_UNAVAILABLE',
      'Could not connect to local AI server. Verify LM Studio server is running and accessible.',
      { details: msg, cause: err }
    );
  }
  return new CodePilotError('AI', 'AI_NETWORK_ERROR', `Failed to reach cloud AI endpoint: ${msg}`, {
    details: msg,
    cause: err,
  });
}

export async function fetchOpenAIModels(
  config: ProviderEndpointConfig,
  externalSignal?: AbortSignal
): Promise<AIModelInfo[]> {
  const baseUrl = normalizeBaseUrl(config.endpoint);
  const { signal, cleanup, didTimeout } = createTimeoutController(Math.min(config.timeoutMs, 15000), externalSignal);

  try {
    const response = await fetch(`${baseUrl}/models`, {
      method: 'GET',
      headers: createHeaders(config.apiKey, config.extraHeaders),
      signal,
    });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      throw mapHttpError(response.status, bodyText, config.mode);
    }

    const json = (await response.json()) as {
      data?: Array<{ id?: string; object?: string; owned_by?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };

    const rawList = Array.isArray(json.data)
      ? json.data
      : Array.isArray(json.models)
        ? json.models.map((m) => ({ id: m.id ?? m.name }))
        : [];

    return rawList
      .filter((m): m is { id: string; object?: string; owned_by?: string } => typeof m.id === 'string' && m.id.trim().length > 0)
      .map((m) => ({
        id: m.id.trim(),
        object: m.object,
        ownedBy: m.owned_by,
      }));
  } catch (err) {
    throw mapTransportError(err, config.mode, didTimeout());
  } finally {
    cleanup();
  }
}

export async function testOpenAIConnection(
  config: ProviderEndpointConfig,
  externalSignal?: AbortSignal
): Promise<ConnectionTestResult> {
  try {
    const models = await fetchOpenAIModels(config, externalSignal);
    if (models.length === 0) {
      return {
        state: 'model_unavailable',
        models: [],
        message:
          config.mode === 'local'
            ? 'Local AI server responded, but no models are currently listed. Load or select a model in LM Studio.'
            : 'Endpoint responded, but no models were returned.',
      };
    }

    if (config.model.trim()) {
      const exists = models.some((m) => m.id === config.model.trim());
      if (!exists) {
        return {
          state: 'model_unavailable',
          models,
          message: `Connected to server, but configured model "${config.model}" was not found in the ${models.length} available model(s).`,
        };
      }
    }

    return {
      state: 'connected',
      models,
      message: `Connected (${models.length} model${models.length === 1 ? '' : 's'} available).`,
    };
  } catch (err) {
    const appErr = err instanceof CodePilotError ? err : mapTransportError(err, config.mode, false);
    let state: ConnectionState = 'request_failed';
    if (appErr.code === 'LOCAL_SERVER_UNAVAILABLE' || appErr.code === 'AI_NETWORK_ERROR') {
      state = 'disconnected';
    } else if (appErr.code === 'AUTH_FAILED') {
      state = 'auth_failed';
    } else if (appErr.code === 'MODEL_UNAVAILABLE') {
      state = 'model_unavailable';
    }
    return {
      state,
      models: [],
      message: appErr.message,
    };
  }
}

export async function executeOpenAIChatCompletion(
  config: ProviderEndpointConfig,
  request: ChatCompletionRequest,
  options?: ChatCompletionOptions
): Promise<ChatCompletionResult> {
  const baseUrl = normalizeBaseUrl(config.endpoint);
  const modelId = (request.model || config.model).trim();
  if (!modelId) {
    throw new CodePilotError('AI', 'MODEL_UNAVAILABLE', 'No AI model is selected. Choose a model in Settings.');
  }

  const { signal, cleanup, didTimeout } = createTimeoutController(config.timeoutMs, options?.signal);
  const useStream = Boolean(request.stream && options?.onDelta);

  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: createHeaders(config.apiKey, config.extraHeaders),
      body: JSON.stringify({
        model: modelId,
        messages: request.messages,
        temperature: request.temperature,
        max_tokens: request.maxTokens,
        stream: useStream,
      }),
      signal,
    });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      throw mapHttpError(response.status, bodyText, config.mode);
    }

    const contentType = response.headers.get('content-type') ?? '';
    if (!useStream || !response.body || contentType.includes('application/json')) {
      const json = (await response.json()) as {
        model?: string;
        choices?: Array<{
          message?: { content?: string; reasoning_content?: string };
          text?: string;
          finish_reason?: string;
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
          total_tokens?: number;
        };
      };

      const firstChoice = json.choices?.[0];
      const content = (firstChoice?.message?.content ?? firstChoice?.text ?? '').trim();
      if (!content) {
        throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'The model returned an empty completion.');
      }
      if (useStream && options?.onDelta) {
        options.onDelta(content, content);
      }
      return {
        content,
        model: json.model ?? modelId,
        finishReason: firstChoice?.finish_reason,
        usage: json.usage
          ? {
              promptTokens: json.usage.prompt_tokens,
              completionTokens: json.usage.completion_tokens,
              totalTokens: json.usage.total_tokens,
            }
          : undefined,
      };
    }

    // Parse SSE stream safely across chunk boundaries
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let accumulated = '';
    let resolvedModel = modelId;
    let finishReason: string | undefined;
    let usage: AIUsageInfo | undefined;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(':')) continue;
        if (!trimmed.startsWith('data:')) continue;
        const payloadStr = trimmed.slice(5).trim();
        if (payloadStr === '[DONE]') {
          continue;
        }
        try {
          const parsed = JSON.parse(payloadStr) as {
            model?: string;
            choices?: Array<{
              delta?: { content?: string };
              finish_reason?: string | null;
            }>;
            usage?: {
              prompt_tokens?: number;
              completion_tokens?: number;
              total_tokens?: number;
            };
          };
          if (parsed.model) resolvedModel = parsed.model;
          const choice = parsed.choices?.[0];
          if (choice?.finish_reason) finishReason = choice.finish_reason;
          const delta = choice?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            accumulated += delta;
            options?.onDelta?.(delta, accumulated);
          }
          if (parsed.usage) {
            usage = {
              promptTokens: parsed.usage.prompt_tokens,
              completionTokens: parsed.usage.completion_tokens,
              totalTokens: parsed.usage.total_tokens,
            };
          }
        } catch {
          // Ignore malformed keepalive chunks without crashing valid stream
        }
      }
    }

    // Flush remaining trailing decoder state
    const tail = buffer + decoder.decode();
    if (tail.trim().startsWith('data:')) {
      const payloadStr = tail.trim().slice(5).trim();
      if (payloadStr && payloadStr !== '[DONE]') {
        try {
          const parsed = JSON.parse(payloadStr) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            accumulated += delta;
            options?.onDelta?.(delta, accumulated);
          }
        } catch {
          // Ignore trailing non-JSON
        }
      }
    }

    if (!accumulated.trim()) {
      throw new CodePilotError('AI', 'INVALID_AI_RESPONSE', 'The streaming response completed without output text.');
    }

    return {
      content: accumulated,
      model: resolvedModel,
      finishReason,
      usage,
    };
  } catch (err) {
    throw mapTransportError(err, config.mode, didTimeout());
  } finally {
    cleanup();
  }
}
