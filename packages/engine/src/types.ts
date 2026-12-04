export type Suit = 'H' | 'D' | 'C' | 'S';
export type Rank = '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | 'T' | 'J' | 'Q' | 'K' | 'A';

export type CardCode = `${Rank}${Suit}`;

export interface Card {
  rank: Rank;
  suit: Suit;
}

export type PocketHand = [CardCode, CardCode];
export type BoardId = 0 | 1 | 2;
export type HandIndex = 0 | 1 | 2;

export type GameMode = 'CASH' | 'SIT_N_GO';
export type TableVariant = 'normal' | 'nosebleed';
export type GamePhase = 'LOBBY' | 'SELECTING' | 'MATCHING' | 'BETTING' | 'PAYOUT' | 'ENDED';

export interface Board {
  id: BoardId;
  cards: CardCode[];
  isMystery: boolean;
}

export interface MaskedBoard {
  id: BoardId;
  cards: Array<CardCode | '??'>;
  isMystery: boolean;
  cardCount: number;
}

export interface SitAndGoBaseUnitSettings {
  kind: 'linear';
  initialValue: number;
  incrementPerHand: number;
  fourPlayerMultiplier: number;
  threePlayerMultiplier: number;
  headsUpMultiplier: number;
}

export interface SitAndGoSettings {
  seatTarget: number;
  tableVariant: TableVariant;
  startingStack: number;
  baseUnit: SitAndGoBaseUnitSettings;
}

export interface SitAndGoSettingsInput {
  seatTarget?: number;
  tableVariant?: TableVariant;
  startingStack?: number;
  baseUnit?: Partial<SitAndGoBaseUnitSettings>;
}

export interface SitAndGoFinalStanding {
  playerId: string;
  name: string;
  placement: number;
  endingChips: number;
  lowestChips: number;
  isWinner: boolean;
  isEliminated: boolean;
  points: number;
  metadata?: Record<string, unknown>;
}

export interface SitAndGoState {
  settings: SitAndGoSettings;
  entrants: Array<{
    playerId: string;
    name: string;
    seatIndex: number;
    metadata?: Record<string, unknown>;
  }>;
  bustOrder: string[];
  winnerId: string | null;
  fourPlayerStartHandNumber: number | null;
  threePlayerStartHandNumber: number | null;
  headsUpStartHandNumber: number | null;
  completedAt: string | null;
  finalStandings: SitAndGoFinalStanding[];
}

export type PlayerKind = 'api' | 'random_bot' | 'heuristic_bot';

export interface PlayerBettingActions {
  doubles: BoardId[];
  fold: BoardId | null;
  hasActed: boolean;
}

export interface PlayerState {
  id: string;
  name: string;
  kind: PlayerKind;
  seatIndex: number;
  chips: number;
  startingChips: number;
  eliminated: boolean;
  hand: CardCode[];
  pocketHands: PocketHand[];
  discardedCard: CardCode | null;
  matches: Record<BoardId, HandIndex | null>;
  actions: PlayerBettingActions;
  isReady: boolean;
  metadata?: Record<string, unknown>;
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
  pocketHand: PocketHand;
  handName: string;
  handType: number;
  bestCards: CardCode[];
  folded: boolean;
}

export interface ShowdownBoardResult {
  boardId: BoardId;
  wasMystery: boolean;
  winners: string[];
  winnerHandName: string;
  winningHandType: number;
  bestCards: CardCode[];
  newCardCount: number;
  playerHands: Record<string, ShowdownPlayerHand>;
  payout: Record<string, number>;
  payoutBreakdown: Record<string, PayoutBreakdown>;
}

export interface BettingEventRecord {
  playerId: string;
  playerName: string;
  doubles: BoardId[];
  fold: BoardId | null;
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
      dealtHand: CardCode[];
      pocketHands: PocketHand[];
      discardedCard: CardCode | null;
      matches: Record<BoardId, HandIndex>;
      actions: PlayerBettingActions;
    }
  >;
  bettingEvents: BettingEventRecord[];
  boardResults: ShowdownBoardResult[];
  scoopPlayerId: string | null;
  netPayouts: Record<string, number>;
  bustedPlayerIds: string[];
  completedAt: string;
}

export interface CreateGameConfig {
  id?: string;
  mode?: GameMode;
  variant?: TableVariant;
  maxPlayers?: number;
  startingChips?: number;
  maxHands?: number | null;
  seed?: string | number;
  autoAdvanceHand?: boolean;
  sitAndGo?: SitAndGoSettingsInput;
  metadata?: Record<string, unknown>;
}

export interface AddPlayerInput {
  id?: string;
  name: string;
  kind?: PlayerKind;
  seatIndex?: number;
  metadata?: Record<string, unknown>;
}

export interface StartGameOptions {
  dealerSeatIndex?: number;
  preserveSeatOrder?: boolean;
}

export type GameAction =
  | { type: 'SELECT_HANDS'; hands: [PocketHand, PocketHand, PocketHand] }
  | { type: 'MATCH_BOARD'; matches: Record<BoardId, HandIndex> }
  | { type: 'BET'; doubles: BoardId[]; fold: BoardId | null }
  | { type: 'NEXT_HAND' };

export type ActionErrorCode =
  | 'GAME_NOT_FOUND'
  | 'PLAYER_NOT_FOUND'
  | 'WRONG_PHASE'
  | 'NOT_YOUR_TURN'
  | 'ALREADY_ACTED'
  | 'INVALID_SCHEMA'
  | 'INVALID_CARD_SELECTION'
  | 'INVALID_MATCH_PERMUTATION'
  | 'DUPLICATE_DOUBLE'
  | 'CANNOT_DOUBLE_MYSTERY_BOARD'
  | 'CANNOT_FOLD_MYSTERY_BOARD'
  | 'FOLD_NOT_ALLOWED_HEADS_UP'
  | 'FOLD_NOT_ALLOWED_NOSEBLEED'
  | 'CANNOT_DOUBLE_AND_FOLD_SAME_BOARD'
  | 'TOO_MANY_DOUBLES'
  | 'EXACT_DOUBLES_REQUIRED_NOSEBLEED'
  | 'GAME_ALREADY_STARTED'
  | 'TABLE_FULL'
  | 'SEAT_TAKEN'
  | 'INVALID_SEAT_INDEX'
  | 'NOT_ENOUGH_PLAYERS'
  | 'PLAYER_ELIMINATED';

export interface EngineError {
  code: ActionErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export type EngineResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: EngineError };

export interface LegalActions {
  canAct: boolean;
  expectedAction: GameAction['type'] | null;
  reason?: string;
  selecting?: {
    availableCards: CardCode[];
    requiredPocketHands: 3;
    cardsPerPocketHand: 2;
    discardCount: 1;
  };
  matching?: {
    pocketHands: PocketHand[];
    boardIds: [0, 1, 2];
    mustBePermutationOf: [0, 1, 2];
  };
  betting?: {
    isYourTurn: boolean;
    doublableBoards: BoardId[];
    minDoubles: number;
    maxDoubles: number;
    canFold: boolean;
    foldableBoards: BoardId[];
    mysteryBoards: BoardId[];
    isNosebleed: boolean;
  };
  payout?: {
    canConfirmNextHand: boolean;
  };
}

export interface PublicPlayerInfo {
  id: string;
  name: string;
  kind: PlayerKind;
  seatIndex: number;
  chips: number;
  startingChips: number;
  eliminated: boolean;
  hasSelectedHands: boolean;
  hasMatchedBoards: boolean;
  actions: PlayerBettingActions;
  isReady: boolean;
  metadata?: Record<string, unknown>;
}

export interface PlayerView {
  gameId: string;
  viewerPlayerId: string;
  mode: GameMode;
  variant: TableVariant;
  phase: GamePhase;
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
  bettingEvents: BettingEventRecord[];
  boards: MaskedBoard[];
  self: {
    id: string;
    name: string;
    seatIndex: number;
    chips: number;
    startingChips: number;
    eliminated: boolean;
    hand: CardCode[];
    pocketHands: PocketHand[];
    discardedCard: CardCode | null;
    matches: Record<BoardId, HandIndex | null>;
    actions: PlayerBettingActions;
    isReady: boolean;
  };
  players: PublicPlayerInfo[];
  legalActions: LegalActions;
  lastHand: HandRecord | null;
  sitAndGo: SitAndGoState | null;
}

export interface SpectatorView {
  gameId: string;
  mode: GameMode;
  variant: TableVariant;
  phase: GamePhase;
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
  bettingEvents: BettingEventRecord[];
  boards: MaskedBoard[];
  players: PublicPlayerInfo[];
  lastHand: HandRecord | null;
  sitAndGo: SitAndGoState | null;
}

export interface GameStateSnapshot {
  id: string;
  seed: string;
  mode: GameMode;
  variant: TableVariant;
  phase: GamePhase;
  handNumber: number;
  maxHands: number | null;
  maxPlayers: number;
  startingChips: number;
  autoAdvanceHand: boolean;
  payoutBase: number;
  nosebleedThisHand: boolean;
  scoopPreviousHand: boolean;
  dealerId: string | null;
  dealerSeatIndex: number | null;
  activePlayerId: string | null;
  seatOrder: Array<string | null>;
  bettingOrder: string[];
  bettingEvents: BettingEventRecord[];
  boards: Board[];
  players: Record<string, PlayerState>;
  lastHand: HandRecord | null;
  sitAndGo: SitAndGoState | null;
  createdAt: string;
  endedAt: string | null;
  endReason: string | null;
  metadata?: Record<string, unknown>;
}

export type GameEvent =
  | { type: 'GAME_CREATED'; gameId: string; timestamp: string; mode: GameMode; variant: TableVariant }
  | { type: 'PLAYER_JOINED'; gameId: string; timestamp: string; playerId: string; name: string; seatIndex: number }
  | { type: 'PLAYER_REMOVED'; gameId: string; timestamp: string; playerId: string }
  | { type: 'GAME_STARTED'; gameId: string; timestamp: string; dealerId: string; seatOrder: Array<string | null> }
  | { type: 'HAND_STARTED'; gameId: string; timestamp: string; handNumber: number; dealerId: string; payoutBase: number; isMysteryBoard: boolean }
  | { type: 'PHASE_CHANGED'; gameId: string; timestamp: string; handNumber: number; phase: GamePhase; activePlayerId: string | null }
  | { type: 'PLAYER_ACTED'; gameId: string; timestamp: string; handNumber: number; playerId: string; actionType: GameAction['type'] }
  | { type: 'HAND_COMPLETED'; gameId: string; timestamp: string; handNumber: number; scoopPlayerId: string | null; netPayouts: Record<string, number>; bustedPlayerIds: string[] }
  | { type: 'GAME_ENDED'; gameId: string; timestamp: string; reason: string; winnerId: string | null };
