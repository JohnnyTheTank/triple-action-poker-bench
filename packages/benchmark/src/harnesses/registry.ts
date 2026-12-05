import { OpenRouterProvider, type LlmCompletionRequest, type LlmCompletionResponse, type LlmProvider } from '../providers/openrouter.js';
import type { BenchmarkConfig, ContestantConfig } from '../types.js';
import { AntigravityHarness } from './antigravityHarness.js';
import { ClaudeCodeHarness } from './claudeCodeHarness.js';
import { CodexHarness } from './codexHarness.js';
import { OpenCodeHarness } from './openCodeHarness.js';
import type {
  AgentHarness,
  HarnessHealthStatus,
  HarnessId,
  HarnessSessionMode,
  HarnessToolPolicy,
  HarnessTurnRequest,
  HarnessTurnResult,
} from './types.js';

/**
 * Wraps the direct OpenRouter HTTP provider as an AgentHarness so legacy / reference
 * runs share the exact same registry and reporting model.
 */
export class OpenRouterDirectHarness implements AgentHarness {
  public readonly id = 'openrouter' as const;
  public readonly displayName = 'OpenRouter Direct';

  constructor(private readonly provider: LlmProvider = new OpenRouterProvider()) {}

  async checkHealth(): Promise<HarnessHealthStatus> {
    const hasKey = Boolean(process.env.OPENROUTER_API_KEY);
    return {
      harnessId: this.id,
      displayName: this.displayName,
      available: hasKey,
      binaryPath: 'https://openrouter.ai/api/v1',
      version: 'HTTP API',
      authStatus: hasKey ? 'ok' : 'missing',
      details: hasKey ? 'OPENROUTER_API_KEY is set' : 'OPENROUTER_API_KEY missing in environment',
      installHint: 'Add OPENROUTER_API_KEY=... to .env',
    };
  }

  async completeTurn(request: HarnessTurnRequest): Promise<HarnessTurnResult> {
    const res = await this.provider.complete({
      model: request.harnessModel ?? request.model,
      messages: request.messages,
      temperature: request.temperature,
      maxTokens: request.maxTokens,
      reasoningEffort: request.reasoningEffort,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
    });
    return { ...res };
  }
}

/**
 * Auto-routes a model to its native local agent harness:
 * - Anthropic / Claude -> claude-code
 * - Google / Gemini    -> antigravity
 * - Everything else    -> opencode (or explicit harness override such as codex)
 */
export function autoRouteHarnessForModel(model: string): HarnessId {
  const m = model.trim().toLowerCase();
  if (m.startsWith('anthropic/') || m.startsWith('claude-') || m === 'opus' || m === 'sonnet' || m === 'fable') {
    return 'claude-code';
  }
  if (m.startsWith('google/') || m.startsWith('gemini-')) {
    return 'antigravity';
  }
  return 'opencode';
}

/**
 * Resolves the effective HarnessId for a contestant configuration.
 */
export function resolveContestantHarnessId(
  contestant: ContestantConfig,
  configDefaultHarness?: HarnessId | 'auto',
): HarnessId | undefined {
  if (contestant.type === 'heuristic_bot' || contestant.type === 'random_bot' || contestant.type === 'mock_llm') {
    return undefined;
  }
  if (contestant.type === 'openrouter' && !contestant.harness) {
    return 'openrouter';
  }
  const explicit = contestant.harness ?? configDefaultHarness ?? 'auto';
  if (explicit === 'auto') {
    return autoRouteHarnessForModel(contestant.model ?? '');
  }
  return explicit;
}

/**
 * Central pluggable registry for all Agent Harnesses.
 * New harnesses (e.g. cursor-agent, gemini-cli, aider, custom wrappers) can be
 * registered at runtime via `registry.register(myHarness)`.
 */
export class HarnessRegistry {
  private readonly harnesses = new Map<string, AgentHarness>();

  register(harness: AgentHarness): this {
    this.harnesses.set(harness.id, harness);
    return this;
  }

  get(id: HarnessId): AgentHarness | undefined {
    return this.harnesses.get(id);
  }

  getOrThrow(id: HarnessId): AgentHarness {
    const h = this.harnesses.get(id);
    if (!h) {
      const available = [...this.harnesses.keys()].join(', ');
      throw new Error(`Unknown harness "${id}". Registered harnesses: ${available}`);
    }
    return h;
  }

  list(): AgentHarness[] {
    return [...this.harnesses.values()];
  }

  has(id: HarnessId): boolean {
    return this.harnesses.has(id);
  }
}

export function createDefaultHarnessRegistry(openRouterProvider?: LlmProvider): HarnessRegistry {
  return new HarnessRegistry()
    .register(new ClaudeCodeHarness())
    .register(new AntigravityHarness())
    .register(new OpenCodeHarness())
    .register(new CodexHarness())
    .register(new OpenRouterDirectHarness(openRouterProvider));
}

export interface HarnessProviderAdapterOptions {
  harness: AgentHarness;
  contestant: ContestantConfig;
  config: Pick<BenchmarkConfig, 'toolPolicy' | 'sessionMode'>;
  cwd: string;
}

/**
 * Adapts an AgentHarness to the LlmProvider interface used by LlmBenchmarkAgent,
 * tracking optional per-game sessionId continuity cleanly.
 */
export class HarnessLlmProvider implements LlmProvider {
  private activeSessionId?: string;
  public readonly harnessId: HarnessId;

  constructor(private readonly options: HarnessProviderAdapterOptions) {
    this.harnessId = options.harness.id;
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletionResponse> {
    const toolPolicy: HarnessToolPolicy = this.options.contestant.toolPolicy ?? this.options.config.toolPolicy ?? 'none';
    const sessionMode: HarnessSessionMode =
      this.options.contestant.sessionMode ?? this.options.config.sessionMode ?? 'stateless';

    const result = await this.options.harness.completeTurn({
      model: request.model,
      harnessModel: this.options.contestant.harnessModel,
      messages: request.messages,
      reasoningEffort: request.reasoningEffort,
      maxTokens: request.maxTokens,
      temperature: request.temperature,
      toolPolicy,
      sessionMode,
      sessionId: sessionMode === 'per_game' ? this.activeSessionId : undefined,
      cwd: this.options.cwd,
      binaryPath: this.options.contestant.binaryPath,
      extraArgs: this.options.contestant.extraArgs,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
    });

    if (sessionMode === 'per_game' && result.sessionId) {
      this.activeSessionId = result.sessionId;
    }

    return {
      content: result.content,
      reasoning: result.reasoning,
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens,
      totalTokens: result.totalTokens,
      costUsd: result.costUsd,
      latencyMs: result.latencyMs,
    };
  }

  async cleanup(): Promise<void> {
    if (this.activeSessionId && this.options.harness.cleanupSession) {
      await this.options.harness.cleanupSession(this.activeSessionId);
    }
    this.activeSessionId = undefined;
  }
}
