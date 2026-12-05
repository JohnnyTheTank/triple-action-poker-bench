import cors from '@fastify/cors';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { CreateGameConfig, GameMode, PlayerKind, TableVariant } from '@tap-bench/engine';
import { computeGlobalLeaderboard, deleteSavedRun, listSavedRuns, readSavedRun, readSavedRunGame } from './runsReader.js';
import { GameStore, type GameSession } from './store.js';

export interface ApiServerOptions {
  runsDir?: string;
  logger?: boolean;
  store?: GameStore;
}

const CreateGameBodySchema = z.object({
  id: z.string().min(1).max(128).optional(),
  mode: z.enum(['CASH', 'SIT_N_GO']).optional(),
  variant: z.enum(['normal', 'nosebleed']).optional(),
  maxPlayers: z.number().int().min(2).max(5).optional(),
  startingChips: z.number().int().min(10).max(1_000_000).optional(),
  maxHands: z.number().int().min(1).max(10_000).nullable().optional(),
  seed: z.union([z.string(), z.number()]).optional(),
  autoAdvanceHand: z.boolean().optional(),
  sitAndGo: z
    .object({
      seatTarget: z.number().int().min(2).max(5).optional(),
      tableVariant: z.enum(['normal', 'nosebleed']).optional(),
      startingStack: z.number().int().min(10).max(1_000_000).optional(),
      baseUnit: z
        .object({
          kind: z.literal('linear').optional(),
          initialValue: z.number().int().min(1).optional(),
          incrementPerHand: z.number().int().min(0).optional(),
          fourPlayerMultiplier: z.number().int().min(1).optional(),
          threePlayerMultiplier: z.number().int().min(1).optional(),
          headsUpMultiplier: z.number().int().min(1).optional(),
        })
        .optional(),
    })
    .optional(),
  metadata: z.record(z.unknown()).optional(),
});

const AddPlayerBodySchema = z.object({
  id: z.string().min(1).max(128).optional(),
  name: z.string().min(1).max(64),
  kind: z.enum(['api', 'random_bot', 'heuristic_bot']).optional(),
  seatIndex: z.number().int().min(0).max(4).optional(),
  metadata: z.record(z.unknown()).optional(),
});

const StartGameBodySchema = z
  .object({
    dealerSeatIndex: z.number().int().min(0).max(4).optional(),
    preserveSeatOrder: z.boolean().optional(),
  })
  .optional();

function extractBearerOrHeader(req: FastifyRequest, headerName: string): string | null {
  const direct = req.headers[headerName];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  return null;
}

function isAdminAuthorized(req: FastifyRequest, session: GameSession): boolean {
  const token = extractBearerOrHeader(req, 'x-admin-token');
  return token === session.adminToken;
}

function isPlayerAuthorized(req: FastifyRequest, session: GameSession, playerId: string): boolean {
  if (isAdminAuthorized(req, session)) return true;
  const token = extractBearerOrHeader(req, 'x-player-token');
  const expected = session.playerTokens.get(playerId);
  return !!expected && token === expected;
}

export async function createApiServer(options: ApiServerOptions = {}): Promise<FastifyInstance> {
  const store = options.store ?? new GameStore();
  const runsDir = options.runsDir ?? process.env.RUNS_DIR ?? './runs';

  const app = Fastify({
    logger: options.logger ?? false,
  });

  await app.register(cors, { origin: true });

  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Triple Action Poker Benchmark API',
        version: '0.1.0',
        description:
          'Headless, deterministic, 100% API-controllable Triple Action Poker engine and LLM benchmark inspection API.',
      },
      tags: [
        { name: 'games', description: 'Game lifecycle & state inspection' },
        { name: 'players', description: 'Player seating, private views & actions' },
        { name: 'runs', description: 'Saved LLM benchmark runs & replays' },
      ],
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
  });

  app.get('/health', async () => ({
    status: 'ok',
    activeGames: store.listSessions().length,
    timestamp: new Date().toISOString(),
  }));

  // --- Games CRUD & Lifecycle ---

  app.post('/api/v1/games', async (req, reply) => {
    const parsed = CreateGameBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: {
          code: 'INVALID_SCHEMA',
          message: 'Invalid game configuration.',
          details: parsed.error.issues,
        },
      });
    }

    const session = store.createGame(parsed.data as CreateGameConfig);
    return reply.status(201).send({
      gameId: session.gameId,
      adminToken: session.adminToken,
      seed: session.engine.getSeed(),
      state: session.engine.getSpectatorView(),
    });
  });

  app.get('/api/v1/games', async (req) => {
    const query = req.query as { phase?: string; mode?: string };
    const games = store
      .listSessions()
      .map((s) => {
        const snap = s.engine.getSnapshot();
        return {
          gameId: s.gameId,
          mode: snap.mode,
          variant: snap.variant,
          phase: snap.phase,
          handNumber: snap.handNumber,
          maxPlayers: snap.maxPlayers,
          playerCount: Object.keys(snap.players).length,
          thinkingCount: s.thinkingPlayers.size,
          metadata: snap.metadata ?? {},
          players: Object.values(snap.players)
            .sort((a, b) => a.seatIndex - b.seatIndex)
            .map((p) => ({
              id: p.id,
              name: p.name,
              chips: p.chips,
              eliminated: p.eliminated,
              model: String(p.metadata?.model ?? p.kind),
            })),
          createdAt: snap.createdAt,
          endedAt: snap.endedAt,
          winnerId: snap.sitAndGo?.winnerId ?? null,
        };
      })
      .filter((g) => (!query.phase || g.phase === query.phase) && (!query.mode || g.mode === query.mode));

    return { games };
  });

  app.get('/api/v1/games/:gameId', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    return {
      gameId,
      state: session.engine.getSpectatorView(),
    };
  });

  app.get('/api/v1/games/:gameId/admin-state', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    if (!isAdminAuthorized(req, session)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Valid admin token required.' } });
    }
    return {
      gameId,
      state: session.engine.getSnapshot(),
    };
  });

  app.post('/api/v1/games/:gameId/players', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    if (!isAdminAuthorized(req, session)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Valid admin token required.' } });
    }

    const parsed = AddPlayerBodySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: 'INVALID_SCHEMA', message: 'Invalid player payload.', details: parsed.error.issues },
      });
    }

    const res = store.addPlayer(gameId, {
      id: parsed.data.id,
      name: parsed.data.name,
      kind: parsed.data.kind as PlayerKind | undefined,
      seatIndex: parsed.data.seatIndex,
      metadata: parsed.data.metadata,
    });
    if (!res.ok) {
      return reply.status(400).send({ error: res.error });
    }

    return reply.status(201).send({
      playerId: res.value.player.id,
      playerToken: res.value.playerToken,
      seatIndex: res.value.player.seatIndex,
      player: res.value.player,
    });
  });

  app.delete('/api/v1/games/:gameId/players/:playerId', async (req, reply) => {
    const { gameId, playerId } = req.params as { gameId: string; playerId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    if (!isAdminAuthorized(req, session)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Valid admin token required.' } });
    }

    const res = session.engine.removePlayer(playerId);
    if (!res.ok) {
      return reply.status(400).send({ error: res.error });
    }
    session.playerTokens.delete(playerId);
    session.bots.delete(playerId);
    return { removed: true, playerId };
  });

  app.post('/api/v1/games/:gameId/start', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    if (!isAdminAuthorized(req, session)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Valid admin token required.' } });
    }

    const parsed = StartGameBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: { code: 'INVALID_SCHEMA', message: 'Invalid start options.', details: parsed.error.issues },
      });
    }

    const res = store.startGame(gameId, parsed.data ?? {});
    if (!res.ok) {
      return reply.status(400).send({ error: res.error });
    }
    return {
      gameId,
      state: session.engine.getSpectatorView(),
    };
  });

  app.post('/api/v1/games/:gameId/next-hand', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    if (!isAdminAuthorized(req, session)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Valid admin token required.' } });
    }

    const res = store.advanceToNextHand(gameId);
    if (!res.ok) {
      return reply.status(400).send({ error: res.error });
    }
    return {
      gameId,
      state: session.engine.getSpectatorView(),
    };
  });

  app.delete('/api/v1/games/:gameId', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    if (!isAdminAuthorized(req, session)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Valid admin token required.' } });
    }
    store.deleteGame(gameId);
    return { deleted: true, gameId };
  });

  // --- Player Perspective State & Actions ---

  app.get('/api/v1/games/:gameId/players/:playerId/state', async (req, reply) => {
    const { gameId, playerId } = req.params as { gameId: string; playerId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    if (!isPlayerAuthorized(req, session, playerId)) {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'Valid player token for this seat (or admin token) required.' },
      });
    }

    const view = session.engine.getPlayerView(playerId);
    if (!view) {
      return reply.status(404).send({ error: { code: 'PLAYER_NOT_FOUND', message: `Player "${playerId}" not found.` } });
    }
    return { state: view };
  });

  app.post('/api/v1/games/:gameId/players/:playerId/actions', async (req, reply) => {
    const { gameId, playerId } = req.params as { gameId: string; playerId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    if (!isPlayerAuthorized(req, session, playerId)) {
      return reply.status(403).send({
        error: { code: 'FORBIDDEN', message: 'Valid player token for this seat (or admin token) required.' },
      });
    }

    const res = store.submitAction(gameId, playerId, req.body);
    if (!res.ok) {
      const currentView = session.engine.getPlayerView(playerId);
      return reply.status(400).send({
        error: res.error,
        legalActions: currentView?.legalActions ?? null,
      });
    }

    return {
      accepted: true,
      state: res.value,
    };
  });

  // --- Hand History & Live SSE Events ---

  app.get('/api/v1/games/:gameId/hands', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    return {
      gameId,
      hands: session.engine.getHandHistory(),
    };
  });

  app.get('/api/v1/games/:gameId/hands/:handNumber', async (req, reply) => {
    const { gameId, handNumber } = req.params as { gameId: string; handNumber: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    const num = Number(handNumber);
    const hand = Number.isInteger(num) ? session.engine.getHandRecord(num) : null;
    if (!hand) {
      return reply.status(404).send({ error: { code: 'HAND_NOT_FOUND', message: `Hand #${handNumber} not found.` } });
    }
    return { gameId, hand };
  });

  app.get('/api/v1/games/:gameId/live', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    return {
      ...store.buildLivePayload(session),
      hands: session.engine.getHandHistory(),
      traces: session.liveTraces,
    };
  });

  app.post('/api/v1/games/:gameId/thinking', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    const body = (req.body ?? {}) as {
      playerId?: string;
      thinking?: boolean;
      phase?: string;
      model?: string;
      timeoutMs?: number;
    };
    if (!body.playerId || !isPlayerAuthorized(req, session, body.playerId)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Valid admin or player token required.' } });
    }
    store.setThinking(gameId, {
      playerId: body.playerId,
      thinking: Boolean(body.thinking),
      phase: body.phase,
      model: body.model,
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
    });
    return { ok: true };
  });

  app.post('/api/v1/games/:gameId/traces', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const playerId = typeof body.playerId === 'string' ? body.playerId : '';
    if (!playerId || !isPlayerAuthorized(req, session, playerId)) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: 'Valid admin or player token required.' } });
    }
    store.recordTrace(gameId, body as unknown as Parameters<typeof store.recordTrace>[1]);
    return { ok: true };
  });

  app.get('/api/v1/games/:gameId/events', async (req, reply) => {
    const { gameId } = req.params as { gameId: string };
    const session = store.getSession(gameId);
    if (!session) {
      return reply.status(404).send({ error: { code: 'GAME_NOT_FOUND', message: `Game "${gameId}" not found.` } });
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const sendEvent = (eventName: string, data: unknown) => {
      reply.raw.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    // Send initial full live payload + traces
    sendEvent('live_state', store.buildLivePayload(session));
    sendEvent('thinking', Array.from(session.thinkingPlayers.values()));

    const subscriber = (packet: { event: string; data: unknown }) => {
      sendEvent(packet.event, packet.data);
    };
    session.subscribers.add(subscriber);

    const keepalive = setInterval(() => {
      reply.raw.write(': keepalive\n\n');
    }, 15_000);

    req.raw.on('close', () => {
      clearInterval(keepalive);
      session.subscribers.delete(subscriber);
    });
  });

  // --- Quick Demo 5-Player Sit'n'Go (Instant Replay Sandbox for Web UI) ---

  app.post('/api/v1/games/demo-sng', async (req, reply) => {
    const body = (req.body ?? {}) as { variant?: TableVariant; seed?: string; mode?: GameMode };
    const variant: TableVariant = body.variant === 'nosebleed' ? 'nosebleed' : 'normal';
    const seed = body.seed ?? `demo-${Date.now()}`;

    const session = store.createGame({
      mode: 'SIT_N_GO',
      variant,
      maxPlayers: 5,
      startingChips: 225,
      seed,
      autoAdvanceHand: true,
    });

    const roster: Array<{ name: string; kind: PlayerKind }> = [
      { name: 'Heuristic-Alpha', kind: 'heuristic_bot' },
      { name: 'Heuristic-Beta', kind: 'heuristic_bot' },
      { name: 'Heuristic-Gamma', kind: 'heuristic_bot' },
      { name: 'Random-Delta', kind: 'random_bot' },
      { name: 'Random-Epsilon', kind: 'random_bot' },
    ];

    for (const p of roster) {
      store.addPlayer(session.gameId, { name: p.name, kind: p.kind });
    }
    store.startGame(session.gameId);

    const snap = session.engine.getSnapshot();
    return reply.status(201).send({
      gameId: session.gameId,
      seed: snap.seed,
      variant: snap.variant,
      handsPlayed: snap.handNumber,
      standings: snap.sitAndGo?.finalStandings ?? [],
      hands: session.engine.getHandHistory(),
    });
  });

  app.post('/api/v1/games/demo-cash', async (req, reply) => {
    const body = (req.body ?? {}) as { variant?: TableVariant; seed?: string; hands?: number };
    const variant: TableVariant = body.variant === 'nosebleed' ? 'nosebleed' : 'normal';
    const seed = body.seed ?? `demo-cash-${Date.now()}`;
    const maxHands = Math.max(10, Math.min(100, Math.trunc(body.hands ?? 10)));

    const session = store.createGame({
      mode: 'CASH',
      variant,
      maxPlayers: 5,
      startingChips: 500,
      maxHands,
      seed,
      autoAdvanceHand: true,
    });

    const roster: Array<{ name: string; kind: PlayerKind }> = [
      { name: 'Heuristic-Alpha', kind: 'heuristic_bot' },
      { name: 'Heuristic-Beta', kind: 'heuristic_bot' },
      { name: 'Heuristic-Gamma', kind: 'heuristic_bot' },
      { name: 'Random-Delta', kind: 'random_bot' },
      { name: 'Random-Epsilon', kind: 'random_bot' },
    ];

    for (const p of roster) {
      store.addPlayer(session.gameId, { name: p.name, kind: p.kind });
    }
    store.startGame(session.gameId);

    const snap = session.engine.getSnapshot();
    const standings = Object.values(snap.players)
      .sort((a, b) => b.chips - a.chips)
      .map((p, idx) => ({
        playerId: p.id,
        name: p.name,
        placement: idx + 1,
        endingChips: Math.round(p.chips),
        netChips: Math.round(p.chips - p.startingChips),
        points: 0,
      }));

    return reply.status(201).send({
      gameId: session.gameId,
      seed: snap.seed,
      mode: 'CASH',
      variant: snap.variant,
      handsPlayed: snap.handNumber,
      standings,
      hands: session.engine.getHandHistory(),
    });
  });

  // --- Saved Benchmark Runs Inspection & Global Aggregation ---

  app.get('/api/v1/leaderboard', async (req) => {
    const q = req.query as { includeMock?: string; mode?: string; variant?: string; harness?: string };
    return computeGlobalLeaderboard(runsDir, {
      includeMock: q.includeMock === 'true',
      mode: q.mode,
      variant: q.variant,
      harness: q.harness,
    });
  });

  app.get('/api/v1/runs', async () => {
    return { runs: listSavedRuns(runsDir) };
  });

  app.get('/api/v1/runs/:runId', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    const run = readSavedRun(runsDir, runId);
    if (!run) {
      return reply.status(404).send({ error: { code: 'RUN_NOT_FOUND', message: `Run "${runId}" not found.` } });
    }
    return { run };
  });

  app.get('/api/v1/runs/:runId/games/:gameIndex', async (req, reply) => {
    const { runId, gameIndex } = req.params as { runId: string; gameIndex: string };
    const idx = Number(gameIndex);
    if (!Number.isInteger(idx) || idx < 0) {
      return reply.status(400).send({ error: { code: 'INVALID_GAME_INDEX', message: 'Invalid gameIndex.' } });
    }
    const game = readSavedRunGame(runsDir, runId, idx);
    if (!game) {
      return reply.status(404).send({
        error: { code: 'GAME_NOT_FOUND', message: `Game ${gameIndex} in run "${runId}" not found.` },
      });
    }
    return { game };
  });

  app.delete('/api/v1/runs/:runId', async (req, reply) => {
    const { runId } = req.params as { runId: string };
    const deleted = deleteSavedRun(runsDir, runId);
    if (!deleted) {
      return reply.status(404).send({ error: { code: 'RUN_NOT_FOUND', message: `Run "${runId}" not found.` } });
    }
    return { deleted: true, runId };
  });

  return app;
}
