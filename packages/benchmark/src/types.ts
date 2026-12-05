import type { GameAction, GameMode, GamePhase, HandRecord, TableVariant } from '@tap-bench/engine';
import type { HarnessId, HarnessSessionMode, HarnessToolPolicy } from './harnesses/types.js';

export type ContestantType = 'harness' | 'openrouter' | 'heuristic_bot' | 'random_bot' | 'mock_llm';

export interface ContestantConfig {
  id: string;
  name: string;
  type: ContestantType;
  model?: string;
  /** Target agent harness ('claude-code', 'antigravity', 'opencode', 'codex', 'openrouter', or 'auto') */
  harness?: HarnessId | 'auto';
  /** Optional harness-specific model string override (e.g. "openrouter/openai/gpt-6.2-astra") */
  harnessModel?: string;
  /** Tool execution policy inside isolated seat workspace ('none' default, or 'sandboxed') */
  toolPolicy?: HarnessToolPolicy;
  /** Harness session lifecycle ('stateless' default, or 'per_game') */
  sessionMode?: HarnessSessionMode;
  /** Optional explicit CLI binary path override */
  binaryPath?: string;
  /** Optional extra CLI flags appended verbatim */
  extraArgs?: string[];
  temperature?: number;
  maxTokens?: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
  memoryHands?: number;
  systemPromptOverride?: string;
}

export interface PhaseTimeoutsMs {
  SELECTING: number;
  MATCHING: number;
  BETTING: number;
}

export const DEFAULT_PHASE_TIMEOUTS_MS: PhaseTimeoutsMs = {
  SELECTING: 20_000,
  MATCHING: 25_000,
  BETTING: 20_000,
};

export const MIN_CASH_HANDS_PER_GAME = 10;

export interface BenchmarkConfig {
  name: string;
  description?: string;
  mode: GameMode;
  variant: TableVariant;
  maxPlayers: number;
  startingChips?: number;
  /** Number of hands per table/game (Cash requires >= 10). Preferred over maxHands. */
  handsPerGame?: number;
  /** Alias / safety cap for max hands per game (for SNG defaults to 120-200). */
  maxHands?: number | null;
  seed: string;
  duplicateDeals: boolean;
  baseSeedsCount: number;
  concurrency?: number;
  maxRetries?: number;
  timeoutsMs?: Partial<PhaseTimeoutsMs>;
  /** Default harness routing for 'harness' contestants ('auto' routes Anthropic->claude-code, Google->antigravity, others->opencode) */
  defaultHarness?: HarnessId | 'auto';
  /** Default tool execution policy across all harness contestants ('none' default) */
  toolPolicy?: HarnessToolPolicy;
  /** Default harness session mode across all harness contestants ('stateless' default) */
  sessionMode?: HarnessSessionMode;
  apiBaseUrl?: string;
  runsDir?: string;
  contestants: ContestantConfig[];
}

export interface DecisionTrace {
  handNumber: number;
  phase: GamePhase;
  playerId: string;
  contestantId: string;
  contestantName: string;
  model: string;
  harness?: string;
  action: GameAction;
  reasoning: string | null;
  rawResponse: string | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
  attempts: number;
  retries: number;
  usedFallback: boolean;
  timedOut?: boolean;
  timeoutLimitMs?: number;
  errors: string[];
  timestamp: string;
}

export interface SavedGamePlayerSummary {
  playerId: string;
  contestantId: string;
  name: string;
  model: string;
  harness?: string;
  seatIndex: number;
  startingChips: number;
  endingChips: number;
  netChips: number;
  placement: number;
  sngPoints: number;
}

export interface SavedGameArtifact {
  runId: string;
  gameIndex: number;
  gameId: string;
  baseSeed: string;
  seed: string;
  seatRotation: number;
  mode: GameMode;
  variant: TableVariant;
  handsPlayed: number;
  startedAt: string;
  completedAt: string;
  players: SavedGamePlayerSummary[];
  hands: HandRecord[];
  traces: DecisionTrace[];
}

export interface ContestantMetrics {
  contestantId: string;
  name: string;
  model: string;
  type: ContestantType;
  harness?: string;
  gamesPlayed: number;
  handsPlayed: number;
  wins: number;
  top2Finishes: number;
  winRate: number;
  top2Rate: number;
  avgPlacement: number;
  totalSngPoints: number;
  avgSngPoints: number;
  rating: number;
  totalNetChips: number;
  netUnitsPer100Hands: number;
  netUnitsCi95Low: number;
  netUnitsCi95High: number;
  // Triple Action Strategy KPIs
  matchingOptimalityPct: number;
  doubleCount: number;
  doubleWinRate: number;
  foldCount: number;
  foldedBestHandCount: number;
  foldedBestHandRate: number;
  scoopCount: number;
  won72Count: number;
  mysteryBoardsPlayed: number;
  mysteryWinRate: number;
  // Reliability & Cost KPIs
  totalDecisions: number;
  firstTryValidRate: number;
  retryRate: number;
  fallbackRate: number;
  timeoutCount: number;
  timeoutRate: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  totalTokens: number;
  totalCostUsd: number;
  costPer100HandsUsd: number;
}

export interface RunGameIndexEntry {
  gameIndex: number;
  gameId: string;
  seed: string;
  seatRotation: number;
  handsPlayed: number;
  winnerName: string;
  winnerContestantId: string;
  completedAt: string;
  standings: Array<{
    placement: number;
    contestantId: string;
    name: string;
    endingChips: number;
    netChips: number;
    sngPoints: number;
  }>;
}

export interface RunSummary {
  runId: string;
  name: string;
  description?: string;
  status: 'running' | 'completed' | 'failed';
  createdAt: string;
  updatedAt: string;
  config: BenchmarkConfig;
  gamesCompleted: number;
  totalGames: number;
  totalHandsPlayed: number;
  totalCostUsd: number;
  leaderboard: ContestantMetrics[];
  games: RunGameIndexEntry[];
}
