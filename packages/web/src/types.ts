export type BoardId = 0 | 1 | 2;
export type HandIndex = 0 | 1 | 2;

export interface Board {
  id: BoardId;
  cards: string[];
  isMystery: boolean;
}

export interface PayoutBreakdown {
  base: number;
  handName: string;
  doubled: boolean;
  doubledByNames: string[];
  mysteryMultiplier: number;
  is72: boolean;
  scoop: boolean;
  folded: boolean;
  final: number;
}

export interface ShowdownPlayerHand {
  pocketHand: [string, string];
  handName: string;
  handType: number;
  bestCards: string[];
  folded: boolean;
}

export interface ShowdownBoardResult {
  boardId: BoardId;
  wasMystery: boolean;
  winners: string[];
  winnerHandName: string;
  winningHandType: number;
  bestCards: string[];
  newCardCount: number;
  playerHands: Record<string, ShowdownPlayerHand>;
  payout: Record<string, number>;
  payoutBreakdown: Record<string, PayoutBreakdown>;
}

export interface HandRecord {
  handNumber: number;
  dealerId: string;
  dealerSeatIndex: number;
  seatOrder: Array<string | null>;
  activePlayerIds: string[];
  bettingOrder: string[];
  nosebleed: boolean;
  payoutBase: number;
  mysteryBoardIndex: BoardId | null;
  initialBoards: Board[];
  finalBoards: Board[];
  players: Record<
    string,
    {
      id: string;
      name: string;
      seatIndex: number;
      chipsBefore: number;
      chipsAfter: number;
      netChips: number;
      dealtHand: string[];
      pocketHands: [string, string][];
      discardedCard: string | null;
      matches: Record<BoardId, HandIndex>;
      actions: {
        doubles: BoardId[];
        fold: BoardId | null;
        hasActed: boolean;
      };
    }
  >;
  bettingEvents: Array<{
    playerId: string;
    playerName: string;
    doubles: BoardId[];
    fold: BoardId | null;
  }>;
  boardResults: ShowdownBoardResult[];
  scoopPlayerId: string | null;
  netPayouts: Record<string, number>;
  bustedPlayerIds: string[];
  completedAt: string;
}

export interface DecisionTrace {
  handNumber: number;
  phase: string;
  playerId: string;
  contestantId: string;
  contestantName: string;
  model: string;
  harness?: string;
  action: Record<string, unknown>;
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

export interface ContestantMetrics {
  contestantId: string;
  name: string;
  model: string;
  type: string;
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
  totalDecisions: number;
  firstTryValidRate: number;
  retryRate: number;
  fallbackRate: number;
  timeoutCount?: number;
  timeoutRate?: number;
  p50LatencyMs: number;
  p95LatencyMs: number;
  totalTokens: number;
  totalCostUsd: number;
  costPer100HandsUsd: number;
}

export interface RunListEntry {
  runId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  status: string;
  mode: string;
  variant: string;
  gamesCompleted: number;
  totalGames: number;
  totalHandsPlayed?: number;
  totalCostUsd?: number;
  isMockOnly?: boolean;
  contestants: string[];
  topModel: string | null;
}

export interface AggregatedModelMetrics extends ContestantMetrics {
  canonicalKey: string;
  runsCount: number;
  runIds: string[];
}

export interface GlobalLeaderboardData {
  totalRuns: number;
  totalGames: number;
  totalHands: number;
  totalCostUsd: number;
  includedRunIds: string[];
  leaderboard: AggregatedModelMetrics[];
}

export interface RunSummary {
  runId: string;
  name: string;
  description?: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  config: {
    mode: string;
    variant: string;
    maxPlayers: number;
    startingChips?: number;
    handsPerGame?: number;
    maxHands?: number | null;
    duplicateDeals: boolean;
    timeoutsMs?: {
      SELECTING?: number;
      MATCHING?: number;
      BETTING?: number;
    };
  };
  gamesCompleted: number;
  totalGames: number;
  totalHandsPlayed: number;
  totalCostUsd: number;
  leaderboard: ContestantMetrics[];
  games: Array<{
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
  }>;
}

export interface ReplayGameData {
  title: string;
  gameId: string;
  seed: string;
  mode: string;
  variant: string;
  handsPlayed: number;
  players: Array<{
    playerId: string;
    name: string;
    model: string;
    seatIndex: number;
    placement: number;
    endingChips: number;
    netChips: number;
    sngPoints: number;
  }>;
  hands: HandRecord[];
  traces: DecisionTrace[];
}

export interface LiveGameSummary {
  gameId: string;
  mode: string;
  variant: string;
  phase: string;
  handNumber: number;
  maxPlayers: number;
  playerCount: number;
  thinkingCount?: number;
  metadata?: Record<string, unknown>;
  players?: Array<{
    id: string;
    name: string;
    chips: number;
    eliminated: boolean;
    model: string;
  }>;
  createdAt: string;
  endedAt: string | null;
  winnerId: string | null;
}

export interface ThinkingEntry {
  playerId: string;
  playerName: string;
  model: string;
  phase: string;
  startedAt: string;
  timeoutMs?: number;
  deadlineAt?: string;
}

export interface LiveSpectatorState {
  gameId: string;
  mode: string;
  variant: string;
  phase: string;
  handNumber: number;
  maxHands: number | null;
  maxPlayers: number;
  payoutBase: number;
  nosebleedThisHand: boolean;
  scoopPreviousHand: boolean;
  dealerId: string | null;
  dealerSeatIndex: number | null;
  activePlayerId: string | null;
  bettingOrder: string[];
  bettingEvents: Array<{
    playerId: string;
    playerName: string;
    doubles: BoardId[];
    fold: BoardId | null;
  }>;
  boards: Array<{
    id: BoardId;
    cards: string[];
    isMystery: boolean;
    cardCount: number;
  }>;
  players: Array<{
    id: string;
    name: string;
    kind: string;
    seatIndex: number;
    chips: number;
    startingChips: number;
    eliminated: boolean;
    hasSelectedHands: boolean;
    hasMatchedBoards: boolean;
    actions: {
      doubles: BoardId[];
      fold: BoardId | null;
      hasActed: boolean;
    };
    isReady: boolean;
    metadata?: Record<string, unknown>;
  }>;
  lastHand: HandRecord | null;
  sitAndGo: {
    winnerId: string | null;
    finalStandings: Array<{
      playerId: string;
      name: string;
      placement: number;
      endingChips: number;
      points: number;
    }>;
  } | null;
}

export interface BroadcastCardsPayload {
  boards: Array<{ id: BoardId; cards: string[]; isMystery: boolean }>;
  players: Record<
    string,
    {
      hand: string[];
      pocketHands: [string, string][];
      discardedCard: string | null;
      matches: Record<BoardId, HandIndex | null>;
    }
  >;
}

export interface LiveGameDetail {
  gameId: string;
  metadata: Record<string, unknown>;
  state: LiveSpectatorState;
  broadcastCards: BroadcastCardsPayload | null;
  thinking: ThinkingEntry[];
  handsCount: number;
  latestHand: HandRecord | null;
  hands: HandRecord[];
  traces: DecisionTrace[];
}
