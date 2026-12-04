export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlmCompletionRequest {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
  /** Hard wall-clock timeout in ms for this completion call. */
  timeoutMs?: number;
  /** Optional external AbortSignal (e.g. phase shot-clock deadline). */
  signal?: AbortSignal;
}

export interface LlmCompletionResponse {
  content: string;
  reasoning: string | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
}

export interface LlmProvider {
  complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse>;
}

export interface OpenRouterProviderOptions {
  apiKey?: string;
  baseUrl?: string;
  appUrl?: string;
  appTitle?: string;
  timeoutMs?: number;
  maxHttpRetries?: number;
}

interface OpenRouterApiResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    cost?: number;
  };
  error?: {
    message?: string;
    code?: string | number;
  };
}

export class OpenRouterProvider implements LlmProvider {
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly appUrl: string;
  private readonly appTitle: string;
  private readonly timeoutMs: number;
  private readonly maxHttpRetries: number;

  constructor(options: OpenRouterProviderOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.OPENROUTER_API_KEY ?? '';
    this.baseUrl = (options.baseUrl ?? process.env.OPENROUTER_BASE_URL ?? 'https://openrouter.ai/api/v1').replace(/\/+$/, '');
    this.appUrl = options.appUrl ?? process.env.OPENROUTER_APP_URL ?? 'https://github.com/triple-action-poker-bench';
    this.appTitle = options.appTitle ?? process.env.OPENROUTER_APP_TITLE ?? 'Triple Action Poker Bench';
    this.timeoutMs = options.timeoutMs ?? 180_000;
    this.maxHttpRetries = options.maxHttpRetries ?? 3;
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    if (!this.apiKey) {
      throw new Error('OPENROUTER_API_KEY is not set. Add it to .env or your environment before running OpenRouter models.');
    }

    const defaultMaxTokens = request.reasoningEffort ? 12_000 : 4_096;
    const body: Record<string, unknown> = {
      model: request.model,
      messages: request.messages,
      max_tokens: request.maxTokens ?? defaultMaxTokens,
      response_format: { type: 'json_object' },
      usage: { include: true },
    };

    if (request.temperature !== undefined) {
      body.temperature = request.temperature;
    }

    if (request.reasoningEffort) {
      body.reasoning = { effort: request.reasoningEffort };
    }

    const effectiveTimeoutMs = Math.max(500, request.timeoutMs ?? this.timeoutMs);
    const deadlineMs = Date.now() + effectiveTimeoutMs;

    let lastError: Error | null = null;
    for (let attempt = 0; attempt <= this.maxHttpRetries; attempt++) {
      const remainingMs = deadlineMs - Date.now();
      if (remainingMs <= 100 || request.signal?.aborted) {
        throw new Error(`TIMEOUT: Exceeded ${effectiveTimeoutMs}ms deadline for ${request.model}`);
      }

      const started = performance.now();
      const controller = new AbortController();
      const onExternalAbort = () => controller.abort();
      request.signal?.addEventListener('abort', onExternalAbort, { once: true });
      const timer = setTimeout(() => controller.abort(), remainingMs);

      try {
        const res = await fetch(`${this.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': this.appUrl,
            'X-Title': this.appTitle,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        // IMPORTANT: Keep timeout timer & abort listener active while reading the body!
        // OpenRouter sends 200 OK headers immediately and keeps the body stream open while models think.
        const rawText = await res.text();
        const latencyMs = Math.round(performance.now() - started);

        let data: OpenRouterApiResponse;
        try {
          data = JSON.parse(rawText) as OpenRouterApiResponse;
        } catch {
          throw new Error(`OpenRouter returned non-JSON (HTTP ${res.status}): ${rawText.slice(0, 300)}`);
        }

        if (!res.ok || data.error) {
          const msg = data.error?.message ?? `HTTP ${res.status}`;
          const retryable = res.status === 429 || res.status >= 500;
          const backoffMs = 500 * Math.pow(2, attempt);
          if (retryable && attempt < this.maxHttpRetries && deadlineMs - Date.now() > backoffMs + 1500) {
            await sleep(backoffMs);
            continue;
          }
          throw new Error(`OpenRouter API error (${request.model}): ${msg}`);
        }

        const msgObj = data.choices?.[0]?.message;
        let content = '';
        if (typeof msgObj?.content === 'string') {
          content = msgObj.content;
        } else if (Array.isArray(msgObj?.content)) {
          content = msgObj.content.map((part) => part.text ?? '').join('');
        }

        const reasoning = msgObj?.reasoning ?? msgObj?.reasoning_content ?? null;
        const promptTokens = data.usage?.prompt_tokens ?? 0;
        const completionTokens = data.usage?.completion_tokens ?? 0;
        const totalTokens = data.usage?.total_tokens ?? promptTokens + completionTokens;
        const costUsd = typeof data.usage?.cost === 'number' ? data.usage.cost : 0;

        return {
          content,
          reasoning,
          promptTokens,
          completionTokens,
          totalTokens,
          costUsd,
          latencyMs,
        };
      } catch (err) {
        const isAbort =
          (err instanceof Error && err.name === 'AbortError') ||
          controller.signal.aborted ||
          request.signal?.aborted;
        if (isAbort || Date.now() >= deadlineMs) {
          throw new Error(`TIMEOUT: Exceeded ${effectiveTimeoutMs}ms deadline for ${request.model}`);
        }
        lastError = err instanceof Error ? err : new Error(String(err));
        const backoffMs = 500 * Math.pow(2, attempt);
        if (attempt < this.maxHttpRetries && deadlineMs - Date.now() > backoffMs + 1500) {
          await sleep(backoffMs);
          continue;
        }
      } finally {
        clearTimeout(timer);
        request.signal?.removeEventListener('abort', onExternalAbort);
      }
    }

    throw lastError ?? new Error(`OpenRouter request failed for ${request.model}`);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
