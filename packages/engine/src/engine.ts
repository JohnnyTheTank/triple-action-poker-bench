import { randomUUID } from 'node:crypto';
import { Deck } from './deck.js';
import { HandEvaluator, HandType } from './handEvaluator.js';
import { SeededRng } from './rng.js';
import {
  GAME_CONFIG,
  createInitialSitAndGoState,
  getBasePayout,
  getMysteryBoardMultiplier,
  getSitAndGoEffectivePayoutBase,
  getSngPlacementPoints,
  is72Pocket,
  normalizeSitAndGoSettings,
} from './rules.js';
import type {
  AddPlayerInput,
  BettingEventRecord,
  Board,
  BoardId,
  CreateGameConfig,
  EngineResult,
  GameAction,
  GameEvent,
  GameMode,
  GamePhase,
  GameStateSnapshot,
  HandIndex,
  HandRecord,
  PayoutBreakdown,
  PlayerState,
  PlayerView,
  PocketHand,
  ShowdownBoardResult,
  ShowdownPlayerHand,
  SitAndGoFinalStanding,
  SitAndGoState,
  SpectatorView,
  StartGameOptions,
  TableVariant,
} from './types.js';
import {
  parseGameAction,
  validateBetAction,
  validateMatchPermutation,
  validatePocketSelection,
} from './validation.js';
import { buildPlayerView, buildSpectatorView } from './views.js';

export type GameEventListener = (event: GameEvent) => void;

export class GameEngine {
  private readonly rng: SeededRng;
  private readonly deck: Deck;
  private readonly listeners = new Set<GameEventListener>();
  private readonly handHistory: HandRecord[] = [];
  private readonly lowestChipsByPlayer = new Map<string, number>();

  private id: string;
  private mode: GameMode;
  private variant: TableVariant;
  private phase: GamePhase = 'LOBBY';
  private handNumber = 0;
  private maxHands: number | null;
  private maxPlayers: number;
  private startingChips: number;
  private autoAdvanceHand: boolean;
  private payoutBase = 1;
  private nosebleedThisHand = false;
  private scoopPreviousHand = false;
  private isFirstHand = true;
  private dealerId: string | null = null;
  private dealerSeatIndex: number | null = null;
  private activePlayerId: string | null = null;
  private seatOrder: Array<string | null>;
  private bettingOrder: string[] = [];
  private bettingEvents: BettingEventRecord[] = [];
  private boards: Board[] = [];
  private initialBoardsSnapshot: Board[] = [];
  private players: Record<string, PlayerState> = {};
  private lastHand: HandRecord | null = null;
  private sitAndGo: SitAndGoState | null = null;
  private createdAt: string;
  private endedAt: string | null = null;
  private endReason: string | null = null;
  private metadata?: Record<string, unknown>;

  constructor(config: CreateGameConfig = {}) {
    this.id = config.id ?? randomUUID();
    this.rng = new SeededRng(config.seed);
    this.deck = new Deck(this.rng);
    this.mode = config.mode ?? 'SIT_N_GO';
    this.variant = config.variant ?? config.sitAndGo?.tableVariant ?? 'normal';
    this.autoAdvanceHand = config.autoAdvanceHand ?? false;
    this.metadata = config.metadata;
    this.createdAt = new Date().toISOString();

    if (this.mode === 'SIT_N_GO') {
      const sngSettings = normalizeSitAndGoSettings(config.sitAndGo, this.variant, config.maxPlayers);
      this.sitAndGo = createInitialSitAndGoState(sngSettings);
      this.variant = sngSettings.tableVariant;
      this.maxPlayers = sngSettings.seatTarget;
      this.startingChips = config.startingChips ?? sngSettings.startingStack;
      this.sitAndGo.settings.startingStack = this.startingChips;
      this.maxHands = config.maxHands === undefined ? 200 : config.maxHands;
    } else {
      const requestedMax = config.maxPlayers ?? 5;
      this.maxPlayers = Math.min(GAME_CONFIG.MAX_PLAYERS, Math.max(GAME_CONFIG.MIN_PLAYERS, requestedMax));
      this.startingChips = config.startingChips ?? GAME_CONFIG.DEFAULT_CASH_STARTING_CHIPS;
      this.maxHands = config.maxHands === undefined ? 50 : config.maxHands;
    }

    this.seatOrder = Array.from({ length: this.maxPlayers }, () => null);
    this.emit({
      type: 'GAME_CREATED',
      gameId: this.id,
      timestamp: this.createdAt,
      mode: this.mode,
      variant: this.variant,
    });
  }

  subscribe(listener: GameEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: GameEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }

  getGameId(): string {
    return this.id;
  }

  getSeed(): string {
    return this.rng.seed;
  }

  getPhase(): GamePhase {
    return this.phase;
  }

  getHandHistory(): readonly HandRecord[] {
    return this.handHistory;
  }

  getHandRecord(handNumber: number): HandRecord | null {
    return this.handHistory.find((h) => h.handNumber === handNumber) ?? null;
  }

  getSnapshot(): GameStateSnapshot {
    const playersCopy: Record<string, PlayerState> = {};
    for (const [pid, p] of Object.entries(this.players)) {
      playersCopy[pid] = {
        ...p,
        hand: [...p.hand],
        pocketHands: p.pocketHands.map((h) => [h[0], h[1]]),
        matches: { ...p.matches },
        actions: {
          doubles: [...p.actions.doubles],
          fold: p.actions.fold,
          hasActed: p.actions.hasActed,
        },
      };
    }

    return {
      id: this.id,
      seed: this.rng.seed,
      mode: this.mode,
      variant: this.variant,
      phase: this.phase,
      handNumber: this.handNumber,
      maxHands: this.maxHands,
      maxPlayers: this.maxPlayers,
      startingChips: this.startingChips,
      autoAdvanceHand: this.autoAdvanceHand,
      payoutBase: this.payoutBase,
      nosebleedThisHand: this.nosebleedThisHand,
      scoopPreviousHand: this.scoopPreviousHand,
      dealerId: this.dealerId,
      dealerSeatIndex: this.dealerSeatIndex,
      activePlayerId: this.activePlayerId,
      seatOrder: [...this.seatOrder],
      bettingOrder: [...this.bettingOrder],
      bettingEvents: this.bettingEvents.map((e) => ({ ...e, doubles: [...e.doubles] })),
      boards: this.boards.map((b) => ({ ...b, cards: [...b.cards] })),
      players: playersCopy,
      lastHand: this.lastHand,
      sitAndGo: this.sitAndGo ? structuredClone(this.sitAndGo) : null,
      createdAt: this.createdAt,
      endedAt: this.endedAt,
      endReason: this.endReason,
      ...(this.metadata ? { metadata: this.metadata } : {}),
    };
  }

  getPlayerView(playerId: string): PlayerView | null {
    return buildPlayerView(this.getSnapshot(), playerId);
  }

  getSpectatorView(): SpectatorView {
    return buildSpectatorView(this.getSnapshot());
  }

  addPlayer(input: AddPlayerInput): EngineResult<PlayerState> {
    if (this.phase !== 'LOBBY') {
      return {
        ok: false,
        error: {
          code: 'GAME_ALREADY_STARTED',
          message: `Cannot add player while game is in phase "${this.phase}".`,
        },
      };
    }

    const currentCount = Object.keys(this.players).length;
    if (currentCount >= this.maxPlayers) {
      return {
        ok: false,
        error: {
          code: 'TABLE_FULL',
          message: `Table is full (${this.maxPlayers}/${this.maxPlayers}).`,
        },
      };
    }

    let seatIndex = input.seatIndex;
    if (seatIndex !== undefined) {
      if (!Number.isInteger(seatIndex) || seatIndex < 0 || seatIndex >= this.maxPlayers) {
        return {
          ok: false,
          error: {
            code: 'INVALID_SEAT_INDEX',
            message: `Seat index must be between 0 and ${this.maxPlayers - 1}.`,
          },
        };
      }
      if (this.seatOrder[seatIndex] !== null) {
        return {
          ok: false,
          error: {
            code: 'SEAT_TAKEN',
            message: `Seat ${seatIndex} is already occupied.`,
          },
        };
      }
    } else {
      seatIndex = this.seatOrder.findIndex((s) => s === null);
    }

    const playerId = input.id ?? randomUUID();
    const player: PlayerState = {
      id: playerId,
      name: input.name.trim() || `Player-${seatIndex + 1}`,
      kind: input.kind ?? 'api',
      seatIndex,
      chips: this.startingChips,
      startingChips: this.startingChips,
      eliminated: false,
      hand: [],
      pocketHands: [],
      discardedCard: null,
      matches: { 0: null, 1: null, 2: null },
      actions: { doubles: [], fold: null, hasActed: false },
      isReady: false,
      ...(input.metadata ? { metadata: input.metadata } : {}),
    };

    this.players[playerId] = player;
    this.seatOrder[seatIndex] = playerId;
    this.lowestChipsByPlayer.set(playerId, this.startingChips);

    this.emit({
      type: 'PLAYER_JOINED',
      gameId: this.id,
      timestamp: new Date().toISOString(),
      playerId,
      name: player.name,
      seatIndex,
    });

    return { ok: true, value: player };
  }

  removePlayer(playerId: string): EngineResult<true> {
    if (!this.players[playerId]) {
      return {
        ok: false,
        error: {
          code: 'PLAYER_NOT_FOUND',
          message: `Player "${playerId}" is not in this game.`,
        },
      };
    }
    if (this.phase !== 'LOBBY') {
      return {
        ok: false,
        error: {
          code: 'GAME_ALREADY_STARTED',
          message: 'Players can only be removed while in LOBBY phase.',
        },
      };
    }
    const seatIdx = this.seatOrder.indexOf(playerId);
    if (seatIdx !== -1) this.seatOrder[seatIdx] = null;
    delete this.players[playerId];
    this.lowestChipsByPlayer.delete(playerId);

    this.emit({
      type: 'PLAYER_REMOVED',
      gameId: this.id,
      timestamp: new Date().toISOString(),
      playerId,
    });
    return { ok: true, value: true };
  }

  startGame(options: StartGameOptions = {}): EngineResult<GameStateSnapshot> {
    if (this.phase !== 'LOBBY') {
      return {
        ok: false,
        error: {
          code: 'GAME_ALREADY_STARTED',
          message: `Game is already in phase "${this.phase}".`,
        },
      };
    }

    const playerIds = this.getActiveSeatPlayerIds();
    const minRequired = this.mode === 'SIT_N_GO' ? this.maxPlayers : GAME_CONFIG.MIN_PLAYERS;
    if (playerIds.length < minRequired) {
      return {
        ok: false,
        error: {
          code: 'NOT_ENOUGH_PLAYERS',
          message: `Need at least ${minRequired} players to start (${playerIds.length} seated).`,
        },
      };
    }

    if (!options.preserveSeatOrder) {
      const shuffledIds = this.rng.shuffle(playerIds);
      this.seatOrder = Array.from({ length: this.maxPlayers }, (_, idx) => shuffledIds[idx] ?? null);
      shuffledIds.forEach((pid, idx) => {
        this.players[pid].seatIndex = idx;
      });
    }

    if (this.mode === 'SIT_N_GO' && this.sitAndGo) {
      this.sitAndGo.entrants = this.getActiveSeatPlayerIds().map((pid) => {
        const p = this.players[pid];
        return {
          playerId: p.id,
          name: p.name,
          seatIndex: p.seatIndex,
          ...(p.metadata ? { metadata: p.metadata } : {}),
        };
      });
    }

    const seatedActive = this.getActiveSeatPlayerIds();
    if (
      options.dealerSeatIndex !== undefined &&
      options.dealerSeatIndex >= 0 &&
      options.dealerSeatIndex < this.seatOrder.length &&
      this.seatOrder[options.dealerSeatIndex] !== null
    ) {
      this.dealerSeatIndex = options.dealerSeatIndex;
      this.dealerId = this.seatOrder[options.dealerSeatIndex];
    } else {
      const pickedIdx = this.rng.nextInt(seatedActive.length);
      const pickedId = seatedActive[pickedIdx];
      this.dealerId = pickedId;
      this.dealerSeatIndex = this.seatOrder.indexOf(pickedId);
    }

    this.isFirstHand = true;
    this.emit({
      type: 'GAME_STARTED',
      gameId: this.id,
      timestamp: new Date().toISOString(),
      dealerId: this.dealerId!,
      seatOrder: [...this.seatOrder],
    });

    this.startHand();
    return { ok: true, value: this.getSnapshot() };
  }

  submitAction(playerId: string, rawAction: unknown): EngineResult<PlayerView> {
    const player = this.players[playerId];
    if (!player) {
      return {
        ok: false,
        error: {
          code: 'PLAYER_NOT_FOUND',
          message: `Player "${playerId}" is not in game "${this.id}".`,
        },
      };
    }

    if (player.eliminated) {
      return {
        ok: false,
        error: {
          code: 'PLAYER_ELIMINATED',
          message: `Player "${player.name}" has been eliminated.`,
        },
      };
    }

    const parsed = parseGameAction(rawAction);
    if (!parsed.ok) return parsed;
    const action: GameAction = parsed.value;

    const result = this.applyAction(player, action);
    if (!result.ok) return result;

    return { ok: true, value: this.getPlayerView(playerId)! };
  }

  /** Admin/orchestrator shortcut to advance immediately from PAYOUT to next hand (or ENDED). */
  advanceToNextHand(): EngineResult<GameStateSnapshot> {
    if (this.phase !== 'PAYOUT') {
      return {
        ok: false,
        error: {
          code: 'WRONG_PHASE',
          message: `advanceToNextHand() is only valid in PAYOUT phase, currently "${this.phase}".`,
        },
      };
    }
    this.transitionFromPayout();
    return { ok: true, value: this.getSnapshot() };
  }

  private applyAction(player: PlayerState, action: GameAction): EngineResult<true> {
    switch (this.phase) {
      case 'SELECTING':
        return this.handleSelecting(player, action);
      case 'MATCHING':
        return this.handleMatching(player, action);
      case 'BETTING':
        return this.handleBetting(player, action);
      case 'PAYOUT':
        return this.handlePayout(player, action);
      default:
        return {
          ok: false,
          error: {
            code: 'WRONG_PHASE',
            message: `Cannot perform action "${action.type}" during phase "${this.phase}".`,
          },
        };
    }
  }

  private handleSelecting(player: PlayerState, action: GameAction): EngineResult<true> {
    if (action.type !== 'SELECT_HANDS') {
      return {
        ok: false,
        error: {
          code: 'WRONG_PHASE',
          message: `Expected SELECT_HANDS during SELECTING phase, received "${action.type}".`,
        },
      };
    }
    if (player.pocketHands.length === GAME_CONFIG.POCKET_HANDS_COUNT) {
      return {
        ok: false,
        error: {
          code: 'ALREADY_ACTED',
          message: `Player "${player.name}" has already selected pocket hands.`,
        },
      };
    }

    const valid = validatePocketSelection(player.hand, action.hands);
    if (!valid.ok) return valid;

    player.pocketHands = action.hands.map((h) => [h[0], h[1]]);
    player.discardedCard = valid.value.discardedCard;

    this.emit({
      type: 'PLAYER_ACTED',
      gameId: this.id,
      timestamp: new Date().toISOString(),
      handNumber: this.handNumber + 1,
      playerId: player.id,
      actionType: 'SELECT_HANDS',
    });

    if (this.getActivePlayers().every((p) => p.pocketHands.length === GAME_CONFIG.POCKET_HANDS_COUNT)) {
      this.dealBoardsForMatching();
      this.phase = 'MATCHING';
      this.emit({
        type: 'PHASE_CHANGED',
        gameId: this.id,
        timestamp: new Date().toISOString(),
        handNumber: this.handNumber + 1,
        phase: 'MATCHING',
        activePlayerId: null,
      });
    }

    return { ok: true, value: true };
  }

  private handleMatching(player: PlayerState, action: GameAction): EngineResult<true> {
    if (action.type !== 'MATCH_BOARD') {
      return {
        ok: false,
        error: {
          code: 'WRONG_PHASE',
          message: `Expected MATCH_BOARD during MATCHING phase, received "${action.type}".`,
        },
      };
    }
    if (player.matches[0] !== null) {
      return {
        ok: false,
        error: {
          code: 'ALREADY_ACTED',
          message: `Player "${player.name}" has already matched boards.`,
        },
      };
    }

    const valid = validateMatchPermutation(action.matches);
    if (!valid.ok) return valid;

    player.matches = {
      0: action.matches[0],
      1: action.matches[1],
      2: action.matches[2],
    };

    this.emit({
      type: 'PLAYER_ACTED',
      gameId: this.id,
      timestamp: new Date().toISOString(),
      handNumber: this.handNumber + 1,
      playerId: player.id,
      actionType: 'MATCH_BOARD',
    });

    if (this.getActivePlayers().every((p) => p.matches[0] !== null)) {
      this.startBettingPhase();
    }

    return { ok: true, value: true };
  }

  private handleBetting(player: PlayerState, action: GameAction): EngineResult<true> {
    if (action.type !== 'BET') {
      return {
        ok: false,
        error: {
          code: 'WRONG_PHASE',
          message: `Expected BET during BETTING phase, received "${action.type}".`,
        },
      };
    }
    if (this.activePlayerId !== player.id) {
      return {
        ok: false,
        error: {
          code: 'NOT_YOUR_TURN',
          message: `It is not "${player.name}"'s turn to bet (active player: ${this.activePlayerId}).`,
          details: { activePlayerId: this.activePlayerId },
        },
      };
    }
    if (player.actions.hasActed) {
      return {
        ok: false,
        error: {
          code: 'ALREADY_ACTED',
          message: `Player "${player.name}" has already bet this hand.`,
        },
      };
    }

    const activePlayers = this.getActivePlayers();
    const valid = validateBetAction({
      doubles: action.doubles,
      fold: action.fold,
      playerCount: activePlayers.length,
      isNosebleed: this.nosebleedThisHand,
      boards: this.boards,
    });
    if (!valid.ok) return valid;

    player.actions = {
      doubles: valid.value.doubles,
      fold: valid.value.fold,
      hasActed: true,
    };
    this.bettingEvents.push({
      playerId: player.id,
      playerName: player.name,
      doubles: [...valid.value.doubles],
      fold: valid.value.fold,
    });

    this.emit({
      type: 'PLAYER_ACTED',
      gameId: this.id,
      timestamp: new Date().toISOString(),
      handNumber: this.handNumber + 1,
      playerId: player.id,
      actionType: 'BET',
    });

    if (activePlayers.every((p) => p.actions.hasActed)) {
      this.resolveHand();
    } else {
      this.advanceBettingTurn();
    }

    return { ok: true, value: true };
  }

  private handlePayout(player: PlayerState, action: GameAction): EngineResult<true> {
    if (action.type !== 'NEXT_HAND') {
      return {
        ok: false,
        error: {
          code: 'WRONG_PHASE',
          message: `Expected NEXT_HAND during PAYOUT phase, received "${action.type}".`,
        },
      };
    }
    if (player.isReady) {
      return {
        ok: false,
        error: {
          code: 'ALREADY_ACTED',
          message: `Player "${player.name}" already confirmed NEXT_HAND.`,
        },
      };
    }

    player.isReady = true;
    this.emit({
      type: 'PLAYER_ACTED',
      gameId: this.id,
      timestamp: new Date().toISOString(),
      handNumber: this.handNumber,
      playerId: player.id,
      actionType: 'NEXT_HAND',
    });

    if (this.getActivePlayers().every((p) => p.isReady)) {
      this.transitionFromPayout();
    }

    return { ok: true, value: true };
  }

  private transitionFromPayout(): void {
    if (this.mode === 'SIT_N_GO' && this.sitAndGo) {
      if (this.sitAndGo.winnerId !== null || this.getActivePlayers().length < GAME_CONFIG.MIN_PLAYERS) {
        this.completeSitAndGo();
        return;
      }
    }

    if (this.maxHands !== null && this.handNumber >= this.maxHands) {
      this.endGame(`Reached maxHands (${this.maxHands})`);
      return;
    }

    if (this.getActivePlayers().length < GAME_CONFIG.MIN_PLAYERS) {
      this.endGame('Not enough active players to continue');
      return;
    }

    this.startHand();
  }

  private shouldMiddleBoardBeMystery(): boolean {
    if (this.scoopPreviousHand) return true;
    if (this.mode === 'SIT_N_GO' && this.handNumber === 0) return true;
    return false;
  }

  private getCurrentHandPayoutBase(): number {
    if (this.mode !== 'SIT_N_GO' || !this.sitAndGo) return 1;
    return getSitAndGoEffectivePayoutBase(this.sitAndGo.settings, this.handNumber + 1, {
      fourPlayerStartHandNumber: this.sitAndGo.fourPlayerStartHandNumber,
      threePlayerStartHandNumber: this.sitAndGo.threePlayerStartHandNumber,
      headsUpStartHandNumber: this.sitAndGo.headsUpStartHandNumber,
    });
  }

  private startHand(): void {
    const activeSeatIds = this.getActiveSeatPlayerIds();
    this.nosebleedThisHand = this.variant === 'nosebleed';
    this.payoutBase = this.getCurrentHandPayoutBase();
    this.activePlayerId = null;
    this.bettingOrder = [];
    this.bettingEvents = [];

    if (this.isFirstHand) {
      this.isFirstHand = false;
    } else if (activeSeatIds.length >= 2) {
      const currentDealerSeat =
        this.dealerSeatIndex !== null
          ? this.dealerSeatIndex
          : this.dealerId
            ? this.seatOrder.indexOf(this.dealerId)
            : -1;
      const nextSeat = this.findNextActiveSeatIndex(currentDealerSeat);
      this.dealerSeatIndex = nextSeat;
      this.dealerId = nextSeat !== null ? this.seatOrder[nextSeat] : activeSeatIds[0];
    }

    this.deck.reset();
    this.deck.shuffle();

    // Deal 7 cards clockwise starting left of dealer (exact rule order)
    const dealOrder = this.getClockwiseOrderAfterDealer();
    for (const pid of dealOrder) {
      const p = this.players[pid];
      p.hand = this.deck.deal(GAME_CONFIG.HAND_SIZE);
      p.pocketHands = [];
      p.discardedCard = null;
      p.matches = { 0: null, 1: null, 2: null };
      p.actions = { doubles: [], fold: null, hasActed: false };
      p.isReady = false;
    }

    const isMystery = this.shouldMiddleBoardBeMystery();
    this.boards = [
      { id: 0, cards: [], isMystery: false },
      { id: 1, cards: [], isMystery },
      { id: 2, cards: [], isMystery: false },
    ];
    this.initialBoardsSnapshot = [];
    this.phase = 'SELECTING';

    const upcomingHandNum = this.handNumber + 1;
    const now = new Date().toISOString();
    this.emit({
      type: 'HAND_STARTED',
      gameId: this.id,
      timestamp: now,
      handNumber: upcomingHandNum,
      dealerId: this.dealerId!,
      payoutBase: this.payoutBase,
      isMysteryBoard: isMystery,
    });
    this.emit({
      type: 'PHASE_CHANGED',
      gameId: this.id,
      timestamp: now,
      handNumber: upcomingHandNum,
      phase: 'SELECTING',
      activePlayerId: null,
    });
  }

  private dealBoardsForMatching(): void {
    const isMystery = this.boards[1]?.isMystery ?? this.shouldMiddleBoardBeMystery();
    this.boards = [
      { id: 0, cards: this.deck.deal(GAME_CONFIG.BOARD_INITIAL_SIZE[0]), isMystery: false },
      { id: 1, cards: this.deck.deal(GAME_CONFIG.BOARD_INITIAL_SIZE[1]), isMystery },
      { id: 2, cards: this.deck.deal(GAME_CONFIG.BOARD_INITIAL_SIZE[2]), isMystery: false },
    ];
    this.initialBoardsSnapshot = this.boards.map((b) => ({ ...b, cards: [...b.cards] }));
  }

  private startBettingPhase(): void {
    this.phase = 'BETTING';
    this.bettingOrder = this.getClockwiseOrderAfterDealer();
    this.activePlayerId = this.bettingOrder[0] ?? null;

    this.emit({
      type: 'PHASE_CHANGED',
      gameId: this.id,
      timestamp: new Date().toISOString(),
      handNumber: this.handNumber + 1,
      phase: 'BETTING',
      activePlayerId: this.activePlayerId,
    });
  }

  private advanceBettingTurn(): void {
    const currentIdx = this.bettingOrder.indexOf(this.activePlayerId!);
    for (let offset = 1; offset <= this.bettingOrder.length; offset++) {
      const pid = this.bettingOrder[(currentIdx + offset) % this.bettingOrder.length];
      const candidate = this.players[pid];
      if (candidate && !candidate.eliminated && !candidate.actions.hasActed) {
        this.activePlayerId = pid;
        this.emit({
          type: 'PHASE_CHANGED',
          gameId: this.id,
          timestamp: new Date().toISOString(),
          handNumber: this.handNumber + 1,
          phase: 'BETTING',
          activePlayerId: this.activePlayerId,
        });
        return;
      }
    }
    this.resolveHand();
  }

  private resolveHand(): void {
    const activePlayers = this.getActivePlayers();
    const activePlayerIds = activePlayers.map((p) => p.id);

    // Complete boards to 5 cards each (+3, +2, +1)
    const dealtCounts = [3, 2, 1] as const;
    const newCardCounts = this.boards.map((b, i) => (b.isMystery ? 5 : dealtCounts[i]));
    const wasMysteryFlags = this.boards.map((b) => b.isMystery);
    const mysteryMultipliers = this.boards.map((b) =>
      b.isMystery ? getMysteryBoardMultiplier(this.nosebleedThisHand) : 1,
    );

    this.boards[0].cards.push(...this.deck.deal(3));
    this.boards[1].cards.push(...this.deck.deal(2));
    this.boards[2].cards.push(...this.deck.deal(1));

    const chipsBefore: Record<string, number> = {};
    const payouts: Record<string, number> = {};
    for (const p of activePlayers) {
      chipsBefore[p.id] = p.chips;
      payouts[p.id] = 0;
    }

    // Pass 1: Evaluate all hands and determine board winners
    const boardEval = ([0, 1, 2] as BoardId[]).map((bid) => {
      const board = this.boards[bid];
      let bestScore = -1;
      let bestHandName = 'High Card';
      let bestType: HandType = HandType.HighCard;
      let winners: string[] = [];
      let winnerBestCards: Board['cards'] = [];
      const playerHands: Record<string, ShowdownPlayerHand> = {};

      for (const p of activePlayers) {
        const handIdx = p.matches[bid]!;
        const pocket = p.pocketHands[handIdx];
        const evaluated = HandEvaluator.evaluate(pocket, board.cards);
        const isFolded = p.actions.fold === bid;

        playerHands[p.id] = {
          pocketHand: [pocket[0], pocket[1]],
          handName: evaluated.name,
          handType: evaluated.type,
          bestCards: evaluated.bestCards,
          folded: isFolded,
        };

        if (isFolded) continue;

        if (evaluated.score > bestScore) {
          bestScore = evaluated.score;
          bestHandName = evaluated.name;
          bestType = evaluated.type;
          winners = [p.id];
          winnerBestCards = evaluated.bestCards;
        } else if (evaluated.score === bestScore) {
          winners.push(p.id);
        }
      }

      return {
        boardId: bid,
        wasMystery: wasMysteryFlags[bid],
        winners,
        winnerHandName: bestHandName,
        winningHandType: bestType,
        bestCards: winnerBestCards,
        newCardCount: newCardCounts[bid],
        playerHands,
        payout: {} as Record<string, number>,
        payoutBreakdown: {} as Record<string, PayoutBreakdown>,
      };
    });

    // Determine exclusive scoop winner (must win all 3 boards exclusively without splits)
    let scoopPlayerId: string | null = null;
    for (const pid of activePlayerIds) {
      const exclusiveWins = boardEval.filter(
        (b) => b.winners.length === 1 && b.winners[0] === pid,
      ).length;
      if (exclusiveWins === 3) {
        scoopPlayerId = pid;
        break;
      }
    }
    this.scoopPreviousHand = scoopPlayerId !== null;

    // Pass 2: Exact financial transfers (1:1 parity with triple_action_poker/packages/server/src/game.ts)
    const currentHandPayoutBase = this.payoutBase;

    for (const res of boardEval) {
      const bid = res.boardId;
      const { winners, winningHandType } = res;
      const boardMysteryMultiplier = mysteryMultipliers[bid];
      const boardPayout: Record<string, number> = {};
      const breakdown: Record<string, PayoutBreakdown> = {};

      for (const pid of activePlayerIds) {
        boardPayout[pid] = 0;
        breakdown[pid] = {
          base: 0,
          handName: '',
          doubled: false,
          doubledByNames: [],
          mysteryMultiplier: boardMysteryMultiplier,
          is72: false,
          scoop: false,
          folded: false,
          final: 0,
        };
      }

      // Doubles are board-wide across all non-folded players
      const nonFoldedDoublerCount = activePlayers.filter(
        (p) => p.actions.fold !== bid && p.actions.doubles.includes(bid),
      ).length;
      const boardDoublesMultiplier = Math.pow(2, nonFoldedDoublerCount);

      for (const wid of winners) {
        const winner = this.players[wid];
        const wPocket = winner.pocketHands[winner.matches[bid]!];
        const winnerDoubled = winner.actions.doubles.includes(bid);
        const winnerIs72 = is72Pocket(wPocket);
        const winnerScooped = scoopPlayerId === wid;

        let perWinnerMultiplier = 1;
        if (winnerIs72) perWinnerMultiplier *= 2;
        if (winnerScooped) perWinnerMultiplier *= 2;

        for (const loser of activePlayers) {
          if (winners.includes(loser.id)) continue;

          const isFolded = loser.actions.fold === bid;
          const loserDoubled = loser.actions.doubles.includes(bid);

          let payment: number;
          if (isFolded) {
            let foldPenalty = currentHandPayoutBase;
            if (winnerScooped) foldPenalty *= 2;
            if (winnerIs72) foldPenalty *= 2;
            payment = foldPenalty / winners.length;
          } else {
            const totalMultiplier = perWinnerMultiplier * boardDoublesMultiplier * boardMysteryMultiplier;
            payment = (getBasePayout(winningHandType) * currentHandPayoutBase * totalMultiplier) / winners.length;
          }

          payouts[loser.id] -= payment;
          payouts[wid] += payment;
          boardPayout[loser.id] -= payment;
          boardPayout[wid] += payment;

          if (!breakdown[loser.id].base) {
            breakdown[loser.id] = {
              base: getBasePayout(winningHandType) * currentHandPayoutBase,
              handName: res.winnerHandName,
              doubled: loserDoubled,
              doubledByNames: [],
              mysteryMultiplier: boardMysteryMultiplier,
              is72: winnerIs72,
              scoop: winnerScooped,
              folded: isFolded,
              final: 0,
            };
          }
        }

        breakdown[wid] = {
          base: getBasePayout(winningHandType) * currentHandPayoutBase,
          handName: res.winnerHandName,
          doubled: winnerDoubled,
          doubledByNames: [],
          mysteryMultiplier: boardMysteryMultiplier,
          is72: winnerIs72,
          scoop: winnerScooped,
          folded: false,
          final: 0,
        };
      }

      // Split-pot integer rounding (exact parity with triple_action_poker, seeded PRNG)
      if (winners.length > 1) {
        const originalBoardPayout: Record<string, number> = {};
        for (const pid of activePlayerIds) {
          originalBoardPayout[pid] = boardPayout[pid];
          boardPayout[pid] = Math.floor(boardPayout[pid]);
        }

        const sum = Object.values(boardPayout).reduce((s, v) => s + v, 0);
        let deficit = Math.round(-sum);
        const shuffledWinners = this.rng.shuffle(winners);

        for (let i = 0; deficit > 0 && i < shuffledWinners.length; i++) {
          boardPayout[shuffledWinners[i]] += 1;
          deficit -= 1;
        }

        for (const pid of activePlayerIds) {
          payouts[pid] += boardPayout[pid] - originalBoardPayout[pid];
        }
      }

      for (const pid of activePlayerIds) {
        breakdown[pid].doubledByNames = activePlayers
          .filter((p) => p.id !== pid && p.actions.fold !== bid && p.actions.doubles.includes(bid))
          .map((p) => p.name);
        breakdown[pid].final = boardPayout[pid];
      }

      res.payout = boardPayout;
      res.payoutBreakdown = breakdown;
    }

    // Apply chip deltas
    for (const pid of activePlayerIds) {
      this.players[pid].chips += payouts[pid];
      const prevLowest = this.lowestChipsByPlayer.get(pid) ?? this.players[pid].startingChips;
      if (this.players[pid].chips < prevLowest) {
        this.lowestChipsByPlayer.set(pid, this.players[pid].chips);
      }
    }

    this.handNumber += 1;

    // Reveal mystery board after resolution
    for (const board of this.boards) {
      if (board.isMystery) board.isMystery = false;
    }

    // Sit'n'Go eliminations & threshold acceleration
    const bustedPlayerIds = this.updateSitAndGoAfterHand();

    const completedAt = new Date().toISOString();
    const playerSnapshots: HandRecord['players'] = {};
    for (const p of activePlayers) {
      playerSnapshots[p.id] = {
        id: p.id,
        name: p.name,
        seatIndex: p.seatIndex,
        chipsBefore: chipsBefore[p.id],
        chipsAfter: p.chips,
        netChips: payouts[p.id],
        dealtHand: [...p.hand],
        pocketHands: p.pocketHands.map((h) => [h[0], h[1]]),
        discardedCard: p.discardedCard,
        matches: {
          0: p.matches[0]!,
          1: p.matches[1]!,
          2: p.matches[2]!,
        },
        actions: {
          doubles: [...p.actions.doubles],
          fold: p.actions.fold,
          hasActed: p.actions.hasActed,
        },
      };
    }

    const showdownResults: ShowdownBoardResult[] = boardEval.map((r) => ({
      boardId: r.boardId,
      wasMystery: r.wasMystery,
      winners: r.winners,
      winnerHandName: r.winnerHandName,
      winningHandType: r.winningHandType,
      bestCards: r.bestCards,
      newCardCount: r.newCardCount,
      playerHands: r.playerHands,
      payout: r.payout,
      payoutBreakdown: r.payoutBreakdown,
    }));

    const handRecord: HandRecord = {
      handNumber: this.handNumber,
      dealerId: this.dealerId!,
      dealerSeatIndex: this.dealerSeatIndex!,
      seatOrder: [...this.seatOrder],
      activePlayerIds,
      bettingOrder: [...this.bettingOrder],
      nosebleed: this.nosebleedThisHand,
      payoutBase: currentHandPayoutBase,
      mysteryBoardIndex: wasMysteryFlags[1] ? 1 : null,
      initialBoards: this.initialBoardsSnapshot.map((b) => ({ ...b, cards: [...b.cards] })),
      finalBoards: this.boards.map((b) => ({ ...b, cards: [...b.cards] })),
      players: playerSnapshots,
      bettingEvents: this.bettingEvents.map((e) => ({ ...e, doubles: [...e.doubles] })),
      boardResults: showdownResults,
      scoopPlayerId,
      netPayouts: { ...payouts },
      bustedPlayerIds,
      completedAt,
    };

    this.lastHand = handRecord;
    this.handHistory.push(handRecord);
    this.activePlayerId = null;
    this.phase = 'PAYOUT';

    this.emit({
      type: 'HAND_COMPLETED',
      gameId: this.id,
      timestamp: completedAt,
      handNumber: this.handNumber,
      scoopPlayerId,
      netPayouts: { ...payouts },
      bustedPlayerIds,
    });
    this.emit({
      type: 'PHASE_CHANGED',
      gameId: this.id,
      timestamp: completedAt,
      handNumber: this.handNumber,
      phase: 'PAYOUT',
      activePlayerId: null,
    });

    // If SNG is already won or maxHands reached and autoAdvanceHand is enabled, transition immediately
    if (this.autoAdvanceHand) {
      this.transitionFromPayout();
    } else if (this.mode === 'SIT_N_GO' && this.sitAndGo && (this.sitAndGo.winnerId !== null || this.getActivePlayers().length < GAME_CONFIG.MIN_PLAYERS)) {
      this.completeSitAndGo();
    } else if (this.maxHands !== null && this.handNumber >= this.maxHands) {
      this.endGame(`Reached maxHands (${this.maxHands})`);
    }
  }

  private updateSitAndGoAfterHand(): string[] {
    if (this.mode !== 'SIT_N_GO' || !this.sitAndGo) return [];

    const knownBusts = new Set(this.sitAndGo.bustOrder);
    const newlyBusted = Object.values(this.players)
      .filter((p) => !p.eliminated && p.chips <= 0 && !knownBusts.has(p.id))
      .sort((a, b) => a.chips - b.chips || a.seatIndex - b.seatIndex || a.id.localeCompare(b.id));

    for (const player of newlyBusted) {
      this.sitAndGo.bustOrder.push(player.id);
      player.eliminated = true;
    }

    const survivors = Object.values(this.players)
      .filter((p) => !p.eliminated && p.chips > 0)
      .sort((a, b) => b.chips - a.chips || a.seatIndex - b.seatIndex || a.id.localeCompare(b.id));

    if (survivors.length <= 4 && this.sitAndGo.fourPlayerStartHandNumber === null) {
      this.sitAndGo.fourPlayerStartHandNumber = this.handNumber + 1;
    }
    if (survivors.length <= 3 && this.sitAndGo.threePlayerStartHandNumber === null) {
      this.sitAndGo.threePlayerStartHandNumber = this.handNumber + 1;
    }
    if (survivors.length <= 2 && this.sitAndGo.headsUpStartHandNumber === null) {
      this.sitAndGo.headsUpStartHandNumber = this.handNumber + 1;
    }

    if (survivors.length === 1) {
      this.sitAndGo.winnerId = survivors[0].id;
    } else if (survivors.length === 0 && newlyBusted.length > 0) {
      // Edge case: everyone busted on the exact same hand -> highest ending chips wins
      const winner = newlyBusted[newlyBusted.length - 1];
      this.sitAndGo.bustOrder = this.sitAndGo.bustOrder.filter((id) => id !== winner.id);
      this.sitAndGo.winnerId = winner.id;
    }

    return newlyBusted.map((p) => p.id);
  }

  private completeSitAndGo(): void {
    if (!this.sitAndGo) {
      this.endGame('Sit and Go completed');
      return;
    }

    // If ended by maxHands safety cap before a single survivor remained, rank remaining survivors by chips
    if (this.sitAndGo.winnerId === null) {
      const survivors = Object.values(this.players)
        .filter((p) => !this.sitAndGo!.bustOrder.includes(p.id))
        .sort((a, b) => a.chips - b.chips || a.seatIndex - b.seatIndex);
      if (survivors.length > 0) {
        for (let i = 0; i < survivors.length - 1; i++) {
          this.sitAndGo.bustOrder.push(survivors[i].id);
        }
        this.sitAndGo.winnerId = survivors[survivors.length - 1].id;
      }
    }

    const totalEntrants = this.sitAndGo.entrants.length || Object.keys(this.players).length;
    const placementById = new Map<string, number>();
    this.sitAndGo.bustOrder.forEach((pid, idx) => {
      placementById.set(pid, totalEntrants - idx);
    });
    if (this.sitAndGo.winnerId) {
      placementById.set(this.sitAndGo.winnerId, 1);
    }

    const standings: SitAndGoFinalStanding[] = Object.values(this.players).map((p) => {
      const placement = placementById.get(p.id) ?? totalEntrants;
      const isWinner = this.sitAndGo!.winnerId === p.id;
      return {
        playerId: p.id,
        name: p.name,
        placement,
        endingChips: Math.round(p.chips),
        lowestChips: Math.round(this.lowestChipsByPlayer.get(p.id) ?? p.chips),
        isWinner,
        isEliminated: !isWinner,
        points: getSngPlacementPoints(placement, isWinner),
        ...(p.metadata ? { metadata: p.metadata } : {}),
      };
    });

    standings.sort((a, b) => a.placement - b.placement);
    this.sitAndGo.finalStandings = standings;
    this.sitAndGo.completedAt = new Date().toISOString();

    this.endGame('Sit and Go tournament completed', this.sitAndGo.winnerId);
  }

  private endGame(reason: string, winnerId: string | null = null): void {
    this.phase = 'ENDED';
    this.activePlayerId = null;
    this.endedAt = new Date().toISOString();
    this.endReason = reason;

    this.emit({
      type: 'GAME_ENDED',
      gameId: this.id,
      timestamp: this.endedAt,
      reason,
      winnerId,
    });
    this.emit({
      type: 'PHASE_CHANGED',
      gameId: this.id,
      timestamp: this.endedAt,
      handNumber: this.handNumber,
      phase: 'ENDED',
      activePlayerId: null,
    });
  }

  private getActivePlayers(): PlayerState[] {
    return Object.values(this.players).filter((p) => !p.eliminated);
  }

  private getActiveSeatPlayerIds(): string[] {
    return this.seatOrder.filter(
      (pid): pid is string => pid !== null && !!this.players[pid] && !this.players[pid].eliminated,
    );
  }

  private findNextActiveSeatIndex(fromSeatIndex: number): number | null {
    const len = this.seatOrder.length;
    if (len === 0) return null;
    for (let offset = 1; offset <= len; offset++) {
      const idx = (fromSeatIndex + offset + len) % len;
      const pid = this.seatOrder[idx];
      if (pid && this.players[pid] && !this.players[pid].eliminated) {
        return idx;
      }
    }
    return null;
  }

  private getClockwiseOrderAfterDealer(): string[] {
    const len = this.seatOrder.length;
    if (len === 0) return [];
    const startSeat =
      this.dealerSeatIndex !== null
        ? this.dealerSeatIndex
        : this.dealerId
          ? this.seatOrder.indexOf(this.dealerId)
          : 0;
    const order: string[] = [];
    for (let offset = 1; offset <= len; offset++) {
      const idx = (startSeat + offset) % len;
      const pid = this.seatOrder[idx];
      if (pid && this.players[pid] && !this.players[pid].eliminated) {
        order.push(pid);
      }
    }
    return order;
  }
}
