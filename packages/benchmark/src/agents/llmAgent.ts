import {
  HeuristicBot,
  RandomBot,
  parseGameAction,
  type GameAction,
  type HandRecord,
  type PlayerView,
} from '@tap-bench/engine';
import type { ChatMessage, LlmProvider } from '../providers/openrouter.js';
import type { ContestantConfig, DecisionTrace } from '../types.js';
import { DEFAULT_SYSTEM_PROMPT, buildUserPrompt } from './prompts.js';

export interface AgentDecisionResult {
  action: GameAction;
  trace: DecisionTrace;
}

export interface BenchmarkAgent {
  readonly contestant: ContestantConfig;
  readonly harnessId?: string;
  decide(params: {
    view: PlayerView;
    recentHands: readonly HandRecord[];
    timeoutLimitMs?: number;
    submitAttempt: (action: GameAction) => Promise<{ ok: true; view: PlayerView } | { ok: false; errorMessage: string }>;
  }): Promise<{ view: PlayerView; trace: DecisionTrace }>;
  cleanup?(): Promise<void>;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  // Strip optional markdown code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    const parsed = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Try extracting the outermost {...} substring
    const first = candidate.indexOf('{');
    const last = candidate.lastIndexOf('}');
    if (first !== -1 && last > first) {
      try {
        const parsed = JSON.parse(candidate.slice(first, last + 1));
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return null;
      }
    }
  }
  return null;
}

export class LlmBenchmarkAgent implements BenchmarkAgent {
  private readonly fallbackBot: RandomBot;

  constructor(
    public readonly contestant: ContestantConfig,
    private readonly provider: LlmProvider & { cleanup?: () => Promise<void> },
    private readonly maxRetries = 2,
    fallbackSeed = 'llm-fallback',
    public readonly harnessId?: string,
  ) {
    this.fallbackBot = new RandomBot(fallbackSeed);
  }

  async cleanup(): Promise<void> {
    if (this.provider.cleanup) {
      await this.provider.cleanup();
    }
  }

  async decide(params: {
    view: PlayerView;
    recentHands: readonly HandRecord[];
    timeoutLimitMs?: number;
    submitAttempt: (action: GameAction) => Promise<{ ok: true; view: PlayerView } | { ok: false; errorMessage: string }>;
  }): Promise<{ view: PlayerView; trace: DecisionTrace }> {
    const { view, recentHands, timeoutLimitMs, submitAttempt } = params;
    const model = this.contestant.model ?? 'unknown';
    const memoryHands = this.contestant.memoryHands ?? 5;
    const systemPrompt = this.contestant.systemPromptOverride ?? DEFAULT_SYSTEM_PROMPT;

    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: buildUserPrompt(view, recentHands, memoryHands, timeoutLimitMs) },
    ];

    const turnStartedMs = Date.now();
    const deadlineMs = timeoutLimitMs ? turnStartedMs + timeoutLimitMs : null;
    const turnAbort = new AbortController();
    const turnTimer = timeoutLimitMs ? setTimeout(() => turnAbort.abort(), timeoutLimitMs) : null;

    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let totalTokens = 0;
    let totalCostUsd = 0;
    let totalLatencyMs = 0;
    let lastRawResponse: string | null = null;
    let lastReasoning: string | null = null;
    let timedOut = false;
    let attemptsMade = 0;
    const errors: string[] = [];

    try {
      for (let attempt = 1; attempt <= this.maxRetries + 1; attempt++) {
        const remainingMs = deadlineMs !== null ? deadlineMs - Date.now() : undefined;
        if (remainingMs !== undefined && remainingMs <= 150) {
          timedOut = true;
          errors.push(`TIMEOUT: Shot clock (${timeoutLimitMs}ms) expired before attempt ${attempt}`);
          break;
        }

        attemptsMade = attempt;
        let response;
        try {
          const completionPromise = this.provider.complete({
            model,
            messages,
            ...(this.contestant.temperature !== undefined ? { temperature: this.contestant.temperature } : {}),
            ...(this.contestant.maxTokens !== undefined ? { maxTokens: this.contestant.maxTokens } : {}),
            reasoningEffort: this.contestant.reasoningEffort,
            timeoutMs: remainingMs,
            signal: turnAbort.signal,
          });

          // Belt-and-suspenders hard race so even an unresponsive provider/stream can NEVER hang past deadline
          if (remainingMs !== undefined) {
            let raceTimer: ReturnType<typeof setTimeout> | null = null;
            const timeoutPromise = new Promise<never>((_resolve, reject) => {
              raceTimer = setTimeout(() => {
                turnAbort.abort();
                reject(new Error(`TIMEOUT: Hard shot clock (${timeoutLimitMs}ms) expired`));
              }, remainingMs);
            });
            try {
              response = await Promise.race([completionPromise, timeoutPromise]);
            } finally {
              if (raceTimer) clearTimeout(raceTimer);
              // Prevent unhandled rejection if completionPromise rejects after race timeout
              completionPromise.catch(() => {});
            }
          } else {
            response = await completionPromise;
          }
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          errors.push(`Provider error (attempt ${attempt}): ${errMsg}`);
          if (errMsg.startsWith('TIMEOUT:') || turnAbort.signal.aborted || (deadlineMs !== null && Date.now() >= deadlineMs)) {
            timedOut = true;
            break;
          }
          continue;
        }

        totalPromptTokens += response.promptTokens;
        totalCompletionTokens += response.completionTokens;
        totalTokens += response.totalTokens;
        totalCostUsd += response.costUsd;
        totalLatencyMs += response.latencyMs;
        lastRawResponse = response.content;

        const obj = extractJsonObject(response.content);
        if (!obj) {
          const msg = 'Response was not a valid JSON object.';
          const remSec = deadlineMs !== null ? `${Math.max(0, (deadlineMs - Date.now()) / 1000).toFixed(1)}s left` : '';
          errors.push(`Attempt ${attempt}: ${msg}`);
          messages.push({ role: 'assistant', content: response.content });
          messages.push({
            role: 'user',
            content: `ERROR: ${msg}${remSec ? ` (${remSec} on shot clock!)` : ''} Respond ONLY with a valid JSON object for action "${view.legalActions.expectedAction}".`,
          });
          continue;
        }

        const jsonReasoning = typeof obj.reasoning === 'string' ? obj.reasoning.trim() : null;
        lastReasoning = [response.reasoning, jsonReasoning].filter(Boolean).join('\n\n') || null;

        // Ensure type is present if omitted by model
        const actionCandidate = {
          ...obj,
          type: obj.type ?? view.legalActions.expectedAction,
        };
        const parsed = parseGameAction(actionCandidate);
        if (!parsed.ok) {
          const msg = `${parsed.error.code}: ${parsed.error.message}`;
          const remSec = deadlineMs !== null ? `${Math.max(0, (deadlineMs - Date.now()) / 1000).toFixed(1)}s left` : '';
          errors.push(`Attempt ${attempt}: ${msg}`);
          messages.push({ role: 'assistant', content: response.content });
          messages.push({
            role: 'user',
            content: `INVALID ACTION: ${msg}.${remSec ? ` (${remSec} on shot clock!)` : ''} Fix and respond ONLY with valid JSON.`,
          });
          continue;
        }

        const submitRes = await submitAttempt(parsed.value);
        if (submitRes.ok) {
          return {
            view: submitRes.view,
            trace: {
              handNumber: view.handNumber + 1,
              phase: view.phase,
              playerId: view.self.id,
              contestantId: this.contestant.id,
              contestantName: this.contestant.name,
              model,
              ...(this.harnessId ? { harness: this.harnessId } : {}),
              action: parsed.value,
              reasoning: lastReasoning,
              rawResponse: lastRawResponse,
              promptTokens: totalPromptTokens,
              completionTokens: totalCompletionTokens,
              totalTokens,
              costUsd: totalCostUsd,
              latencyMs: Math.max(totalLatencyMs, Date.now() - turnStartedMs),
              attempts: attempt,
              retries: attempt - 1,
              usedFallback: false,
              timedOut: false,
              timeoutLimitMs,
              errors,
              timestamp: new Date().toISOString(),
            },
          };
        }

        const remSec = deadlineMs !== null ? `${Math.max(0, (deadlineMs - Date.now()) / 1000).toFixed(1)}s left` : '';
        errors.push(`Attempt ${attempt}: ${submitRes.errorMessage}`);
        messages.push({ role: 'assistant', content: response.content });
        messages.push({
          role: 'user',
          content: `RULE VIOLATION: ${submitRes.errorMessage}.${remSec ? ` (${remSec} on shot clock!)` : ''} Fix your move and respond ONLY with valid JSON.`,
        });
      }
    } finally {
      if (turnTimer) clearTimeout(turnTimer);
    }

    // Timeout / Exhausted-Retries Fallback:
    // On normal BETTING timeout, submit passive { doubles: [], fold: null } (matches triple_action_poker auto-submit).
    const fallbackAction: GameAction =
      view.legalActions.expectedAction === 'BET' && !view.legalActions.betting?.isNosebleed
        ? { type: 'BET', doubles: [], fold: null }
        : this.fallbackBot.chooseAction(view)!;

    const fallbackSubmit = await submitAttempt(fallbackAction);
    if (!fallbackSubmit.ok) {
      throw new Error(`Fallback move failed unexpectedly: ${fallbackSubmit.errorMessage}`);
    }

    const reasonBanner = timedOut
      ? `[TIMEOUT AFTER ${timeoutLimitMs}ms — AUTO-FALLBACK PLAYED]`
      : `[FALLBACK USED AFTER ${attemptsMade} ATTEMPTS]`;

    return {
      view: fallbackSubmit.view,
      trace: {
        handNumber: view.handNumber + 1,
        phase: view.phase,
        playerId: view.self.id,
        contestantId: this.contestant.id,
        contestantName: this.contestant.name,
        model,
        ...(this.harnessId ? { harness: this.harnessId } : {}),
        action: fallbackAction,
        reasoning: lastReasoning ? `${reasonBanner}\n${lastReasoning}` : reasonBanner,
        rawResponse: lastRawResponse,
        promptTokens: totalPromptTokens,
        completionTokens: totalCompletionTokens,
        totalTokens,
        costUsd: totalCostUsd,
        latencyMs: Math.max(totalLatencyMs, Date.now() - turnStartedMs),
        attempts: Math.max(1, attemptsMade),
        retries: Math.max(0, attemptsMade - 1),
        usedFallback: true,
        timedOut,
        timeoutLimitMs,
        errors,
        timestamp: new Date().toISOString(),
      },
    };
  }
}

export class BotBenchmarkAgent implements BenchmarkAgent {
  private readonly bot: HeuristicBot | RandomBot;

  constructor(
    public readonly contestant: ContestantConfig,
    seed: string,
  ) {
    if (contestant.type === 'random_bot') {
      this.bot = new RandomBot(seed);
    } else {
      this.bot = new HeuristicBot(seed, 100);
    }
  }

  async decide(params: {
    view: PlayerView;
    recentHands: readonly HandRecord[];
    submitAttempt: (action: GameAction) => Promise<{ ok: true; view: PlayerView } | { ok: false; errorMessage: string }>;
  }): Promise<{ view: PlayerView; trace: DecisionTrace }> {
    const { view, submitAttempt } = params;
    const started = performance.now();
    const action = this.bot.chooseAction(view)!;
    const latencyMs = Math.max(1, Math.round(performance.now() - started));

    const submitRes = await submitAttempt(action);
    if (!submitRes.ok) {
      throw new Error(`Bot "${this.contestant.name}" produced invalid action: ${submitRes.errorMessage}`);
    }

    const isMockLlm = this.contestant.type === 'mock_llm';
    const reasoning = isMockLlm ? buildSyntheticReasoning(view, action) : null;

    return {
      view: submitRes.view,
      trace: {
        handNumber: view.handNumber + 1,
        phase: view.phase,
        playerId: view.self.id,
        contestantId: this.contestant.id,
        contestantName: this.contestant.name,
        model: this.contestant.model ?? this.contestant.type,
        action,
        reasoning,
        rawResponse: isMockLlm ? JSON.stringify({ reasoning, ...action }) : null,
        promptTokens: isMockLlm ? 420 : 0,
        completionTokens: isMockLlm ? 95 : 0,
        totalTokens: isMockLlm ? 515 : 0,
        costUsd: isMockLlm ? 0.0004 : 0,
        latencyMs,
        attempts: 1,
        retries: 0,
        usedFallback: false,
        errors: [],
        timestamp: new Date().toISOString(),
      },
    };
  }
}

function buildSyntheticReasoning(view: PlayerView, action: GameAction): string {
  switch (action.type) {
    case 'SELECT_HANDS':
      return `Grouped strongest pairs/suited connectors from [${view.self.hand.join(', ')}] into ${action.hands.map((h) => `[${h.join(' ')}]`).join(', ')} to maximize high-equity board coverage.`;
    case 'MATCH_BOARD':
      return `Matched Pocket ${action.matches[2]} to 4-card Board 2 (made-hand priority), Pocket ${action.matches[1]} to Board 1${view.boards[1].isMystery ? ' (Mystery x4/x8)' : ''}, and Pocket ${action.matches[0]} to 2-card Board 0 for draw upside.`;
    case 'BET': {
      const dbl = action.doubles.length > 0 ? `doubling board(s) [${action.doubles.join(', ')}]` : 'no doubles';
      const fld = action.fold !== null ? `folding board ${action.fold} to limit downside` : 'staying in on all boards';
      return `With stack ${view.self.chips} (base=${view.payoutBase}), choosing ${dbl} and ${fld} based on Monte Carlo board equity and prior table action.`;
    }
    case 'NEXT_HAND':
      return 'Ready for next hand.';
  }
}
