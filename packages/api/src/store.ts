import { randomBytes } from 'node:crypto';
import {
  GameEngine,
  HeuristicBot,
  RandomBot,
  type AddPlayerInput,
  type CreateGameConfig,
  type EngineResult,
  type GameEvent,
  type GameStateSnapshot,
  type PlayerState,
  type PlayerView,
  type StartGameOptions,
} from '@tap-bench/engine';

export interface ThinkingEntry {
  playerId: string;
  playerName: string;
  model: string;
  phase: string;
  startedAt: string;
  timeoutMs?: number;
  deadlineAt?: string;
}

export interface LiveTraceEntry {
  handNumber: number;
  phase: string;
  playerId: string;
  contestantId?: string;
  contestantName: string;
  model: string;
  action: Record<string, unknown>;
  reasoning: string | null;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  costUsd?: number;
  latencyMs?: number;
  attempts?: number;
  retries?: number;
  usedFallback?: boolean;
  errors?: string[];
  timestamp: string;
}

export type SsePacket = {
  event: string;
  data: unknown;
};

export type SseSubscriber = (packet: SsePacket) => void;

export interface GameSession {
  gameId: string;
  engine: GameEngine;
  adminToken: string;
  playerTokens: Map<string, string>;
  bots: Map<string, RandomBot | HeuristicBot>;
  subscribers: Set<SseSubscriber>;
  eventLog: GameEvent[];
  thinkingPlayers: Map<string, ThinkingEntry>;
  liveTraces: LiveTraceEntry[];
  createdAt: string;
}

function makeToken(prefix: string): string {
  return `${prefix}_${randomBytes(18).toString('hex')}`;
}

export class GameStore {
  private readonly sessions = new Map<string, GameSession>();

  createGame(config: CreateGameConfig = {}): GameSession {
    const engine = new GameEngine(config);
    const gameId = engine.getGameId();
    const session: GameSession = {
      gameId,
      engine,
      adminToken: makeToken('adm'),
      playerTokens: new Map(),
      bots: new Map(),
      subscribers: new Set(),
      eventLog: [],
      thinkingPlayers: new Map(),
      liveTraces: [],
      createdAt: new Date().toISOString(),
    };

    engine.subscribe((event) => {
      session.eventLog.push(event);
      if (session.eventLog.length > 1000) {
        session.eventLog.splice(0, session.eventLog.length - 1000);
      }
      this.broadcast(session, 'game_event', event);
      this.broadcast(session, 'live_state', this.buildLivePayload(session));
    });

    this.sessions.set(gameId, session);
    return session;
  }

  broadcast(session: GameSession, event: string, data: unknown): void {
    for (const subscriber of session.subscribers) {
      subscriber({ event, data });
    }
  }

  buildLivePayload(session: GameSession) {
    const snap = session.engine.getSnapshot();
    const spectator = session.engine.getSpectatorView();
    const allowBroadcastCards = Boolean(snap.metadata?.broadcastHoleCards);

    const broadcastCards = allowBroadcastCards
      ? {
          boards: snap.boards.map((b) => ({ id: b.id, cards: [...b.cards], isMystery: b.isMystery })),
          players: Object.fromEntries(
            Object.values(snap.players).map((p) => [
              p.id,
              {
                hand: [...p.hand],
                pocketHands: p.pocketHands.map((h) => [h[0], h[1]]),
                discardedCard: p.discardedCard,
                matches: { ...p.matches },
              },
            ]),
          ),
        }
      : null;

    return {
      gameId: session.gameId,
      metadata: snap.metadata ?? {},
      state: spectator,
      broadcastCards,
      thinking: Array.from(session.thinkingPlayers.values()),
      handsCount: session.engine.getHandHistory().length,
      latestHand: snap.lastHand,
    };
  }

  setThinking(
    gameId: string,
    input: { playerId: string; thinking: boolean; phase?: string; model?: string; timeoutMs?: number },
  ): boolean {
    const session = this.sessions.get(gameId);
    if (!session) return false;
    const snap = session.engine.getSnapshot();
    const player = snap.players[input.playerId];
    if (!player) return false;

    if (input.thinking) {
      const now = Date.now();
      const entry: ThinkingEntry = {
        playerId: player.id,
        playerName: player.name,
        model: input.model ?? String(player.metadata?.model ?? player.kind),
        phase: input.phase ?? snap.phase,
        startedAt: new Date(now).toISOString(),
        ...(input.timeoutMs ? { timeoutMs: input.timeoutMs, deadlineAt: new Date(now + input.timeoutMs).toISOString() } : {}),
      };
      session.thinkingPlayers.set(player.id, entry);
    } else {
      session.thinkingPlayers.delete(player.id);
    }

    this.broadcast(session, 'thinking', Array.from(session.thinkingPlayers.values()));
    return true;
  }

  recordTrace(gameId: string, trace: LiveTraceEntry): boolean {
    const session = this.sessions.get(gameId);
    if (!session) return false;
    session.liveTraces.push(trace);
    if (session.liveTraces.length > 1000) {
      session.liveTraces.splice(0, session.liveTraces.length - 1000);
    }
    this.broadcast(session, 'trace', trace);
    return true;
  }

  getSession(gameId: string): GameSession | null {
    return this.sessions.get(gameId) ?? null;
  }

  listSessions(): GameSession[] {
    return Array.from(this.sessions.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  deleteGame(gameId: string): boolean {
    const session = this.sessions.get(gameId);
    if (!session) return false;
    session.subscribers.clear();
    return this.sessions.delete(gameId);
  }

  addPlayer(
    gameId: string,
    input: AddPlayerInput,
  ): EngineResult<{ player: PlayerState; playerToken: string }> {
    const session = this.sessions.get(gameId);
    if (!session) {
      return {
        ok: false,
        error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` },
      };
    }

    const res = session.engine.addPlayer(input);
    if (!res.ok) return res;

    const player = res.value;
    const playerToken = makeToken('plr');
    session.playerTokens.set(player.id, playerToken);

    if (player.kind === 'random_bot') {
      session.bots.set(player.id, new RandomBot(`${session.engine.getSeed()}:bot:${player.id}`));
    } else if (player.kind === 'heuristic_bot') {
      session.bots.set(player.id, new HeuristicBot(`${session.engine.getSeed()}:bot:${player.id}`, 120));
    }

    return { ok: true, value: { player, playerToken } };
  }

  startGame(gameId: string, options: StartGameOptions = {}): EngineResult<GameStateSnapshot> {
    const session = this.sessions.get(gameId);
    if (!session) {
      return {
        ok: false,
        error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` },
      };
    }

    const res = session.engine.startGame(options);
    if (!res.ok) return res;

    this.autoPlayBots(session);
    return { ok: true, value: session.engine.getSnapshot() };
  }

  submitAction(gameId: string, playerId: string, action: unknown): EngineResult<PlayerView> {
    const session = this.sessions.get(gameId);
    if (!session) {
      return {
        ok: false,
        error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` },
      };
    }

    const res = session.engine.submitAction(playerId, action);
    if (!res.ok) return res;

    session.thinkingPlayers.delete(playerId);
    this.autoPlayBots(session);
    return { ok: true, value: session.engine.getPlayerView(playerId)! };
  }

  advanceToNextHand(gameId: string): EngineResult<GameStateSnapshot> {
    const session = this.sessions.get(gameId);
    if (!session) {
      return {
        ok: false,
        error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` },
      };
    }
    const res = session.engine.advanceToNextHand();
    if (!res.ok) return res;

    this.autoPlayBots(session);
    return { ok: true, value: session.engine.getSnapshot() };
  }

  autoPlayBots(session: GameSession): void {
    if (session.bots.size === 0) return;

    let guard = 0;
    while (guard < 500 && session.engine.getPhase() !== 'ENDED') {
      guard += 1;
      let progressed = false;

      for (const [botId, bot] of session.bots.entries()) {
        const view = session.engine.getPlayerView(botId);
        if (!view || !view.legalActions.canAct) continue;
        const action = bot.chooseAction(view);
        if (!action) continue;
        const result = session.engine.submitAction(botId, action);
        if (result.ok) {
          progressed = true;
        }
      }

      if (!progressed) break;
    }
  }
}
