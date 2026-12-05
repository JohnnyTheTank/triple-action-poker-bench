import path from 'node:path';
import {
  ApiClientError,
  TripleActionApiClient,
  createApiServer,
  createFastifyInjectTransport,
} from '@tap-bench/api';
import { getSngPlacementPoints, type GameAction, type HandRecord } from '@tap-bench/engine';
import { BotBenchmarkAgent, LlmBenchmarkAgent, type BenchmarkAgent } from '../agents/llmAgent.js';
import {
  HarnessLlmProvider,
  SeatWorkspaceManager,
  checkHarnessesHealth,
  createDefaultHarnessRegistry,
  formatHealthReport,
  resolveContestantHarnessId,
  type HarnessRegistry,
} from '../harnesses/index.js';
import { computeBenchmarkMetrics } from '../metrics/analytics.js';
import { type LlmProvider } from '../providers/openrouter.js';
import { RunStore } from '../storage/runStore.js';
import {
  DEFAULT_PHASE_TIMEOUTS_MS,
  MIN_CASH_HANDS_PER_GAME,
  type BenchmarkConfig,
  type ContestantConfig,
  type DecisionTrace,
  type PhaseTimeoutsMs,
  type RunGameIndexEntry,
  type RunSummary,
  type SavedGameArtifact,
  type SavedGamePlayerSummary,
} from '../types.js';
import { buildMatchSchedule, type ScheduledGame } from './scheduler.js';

export interface RunBenchmarkOptions {
  runId?: string;
  provider?: LlmProvider;
  harnessRegistry?: HarnessRegistry;
  skipPreflight?: boolean;
  onProgress?: (message: string) => void;
  /** If true, always run in-process without probing localhost:4500 (used in unit tests). */
  forceEmbedded?: boolean;
}

async function detectLiveApiUrl(): Promise<string | null> {
  const port = process.env.API_PORT ?? '4500';
  const host = process.env.API_HOST ?? '127.0.0.1';
  const candidate = `http://${host}:${port}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const res = await fetch(`${candidate}/health`, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) return candidate;
  } catch {
    clearTimeout(timer);
  }
  return null;
}

export function resolveGameMaxHands(config: BenchmarkConfig): number | null {
  const configured = config.handsPerGame ?? config.maxHands;
  if (config.mode === 'CASH') {
    const hands = configured ?? 20;
    if (!Number.isInteger(hands) || hands < MIN_CASH_HANDS_PER_GAME) {
      throw new Error(
        `Cash benchmark requires at least ${MIN_CASH_HANDS_PER_GAME} hands per game (handsPerGame/maxHands=${String(hands)}).`,
      );
    }
    return hands;
  }
  return configured === undefined ? 150 : configured;
}

export class BenchmarkRunner {
  async run(config: BenchmarkConfig, options: RunBenchmarkOptions = {}): Promise<RunSummary> {
    const resolvedMaxHands = resolveGameMaxHands(config);
    const normalizedConfig: BenchmarkConfig = {
      ...config,
      ...(config.mode === 'CASH' ? { handsPerGame: resolvedMaxHands ?? 20 } : {}),
      maxHands: resolvedMaxHands,
    };
    const log = options.onProgress ?? ((msg: string) => console.log(msg));
    const runsRoot = path.resolve(process.cwd(), normalizedConfig.runsDir ?? './runs');
    const runId =
      options.runId ??
      `${slugify(normalizedConfig.name)}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;

    const store = new RunStore(runsRoot, runId);
    const schedule = buildMatchSchedule(normalizedConfig);
    const createdAt = store.loadSummary()?.createdAt ?? new Date().toISOString();

    // Connect to explicit apiBaseUrl, OR auto-detect a running local API server for Live Arena watching!
    let embeddedApp: Awaited<ReturnType<typeof createApiServer>> | null = null;
    let apiClient: TripleActionApiClient;
    let isExternalApi = false;

    const resolvedApiUrl = config.apiBaseUrl ?? (options.forceEmbedded ? null : await detectLiveApiUrl());
    if (resolvedApiUrl) {
      isExternalApi = true;
      apiClient = new TripleActionApiClient(resolvedApiUrl);
      log(`[Bench] Live API detected at ${resolvedApiUrl} — watch live in Web UI (http://localhost:5175 -> Live Arena)!`);
    } else {
      embeddedApp = await createApiServer({ runsDir: runsRoot });
      apiClient = new TripleActionApiClient(createFastifyInjectTransport(embeddedApp));
    }

    const registry = options.harnessRegistry ?? createDefaultHarnessRegistry(options.provider);
    const concurrency = Math.max(1, config.concurrency ?? 2);

    // Preflight check: verify all required local harnesses exist before starting games
    const usesCliHarnesses = normalizedConfig.contestants.some((c) => {
      const hId = resolveContestantHarnessId(c, normalizedConfig.defaultHarness);
      return Boolean(hId && hId !== 'openrouter');
    });
    if (!options.skipPreflight && usesCliHarnesses) {
      const preflight = await checkHarnessesHealth(registry, normalizedConfig);
      if (!preflight.ok) {
        const report = formatHealthReport(preflight.statuses);
        throw new Error(`Harness preflight failed — missing required CLI(s):\n\n${report}`);
      }
    }

    const writeCheckpoint = (status: RunSummary['status']): RunSummary => {
      const completed = store.loadCompletedGames().sort((a, b) => a.gameIndex - b.gameIndex);
      const leaderboard = computeBenchmarkMetrics(normalizedConfig.contestants, completed, {
        computeMatchingOracle: true,
        mode: normalizedConfig.mode,
        defaultHarness: normalizedConfig.defaultHarness,
      });
      const gamesIndex: RunGameIndexEntry[] = completed.map((g) => {
        const winner = g.players.find((p) => p.placement === 1) ?? g.players[0];
        return {
          gameIndex: g.gameIndex,
          gameId: g.gameId,
          seed: g.seed,
          seatRotation: g.seatRotation,
          handsPlayed: g.handsPlayed,
          winnerName: winner?.name ?? 'Unknown',
          winnerContestantId: winner?.contestantId ?? '',
          completedAt: g.completedAt,
          standings: g.players.map((p) => ({
            placement: p.placement,
            contestantId: p.contestantId,
            name: p.name,
            endingChips: p.endingChips,
            netChips: p.netChips,
            sngPoints: p.sngPoints,
          })),
        };
      });

      const totalHandsPlayed = completed.reduce((s, g) => s + g.handsPlayed, 0);
      const totalCostUsd = leaderboard.reduce((s, m) => s + m.totalCostUsd, 0);

      const summary: RunSummary = {
        runId,
        name: config.name,
        description: config.description,
        status,
        createdAt,
        updatedAt: new Date().toISOString(),
        config: normalizedConfig,
        gamesCompleted: completed.length,
        totalGames: schedule.length,
        totalHandsPlayed,
        totalCostUsd: Math.round(totalCostUsd * 10000) / 10000,
        leaderboard,
        games: gamesIndex,
      };
      store.saveSummary(summary);
      return summary;
    };

    try {
      const pending = schedule.filter((item) => !store.hasCompletedGame(item.gameIndex));
      const tSel = config.timeoutsMs?.SELECTING ?? DEFAULT_PHASE_TIMEOUTS_MS.SELECTING;
      const tMat = config.timeoutsMs?.MATCHING ?? DEFAULT_PHASE_TIMEOUTS_MS.MATCHING;
      const tBet = config.timeoutsMs?.BETTING ?? DEFAULT_PHASE_TIMEOUTS_MS.BETTING;
      log(
        `[Bench] Run "${runId}" (${normalizedConfig.mode}/${normalizedConfig.variant}${normalizedConfig.mode === 'CASH' ? `, ${resolvedMaxHands} hands/game` : ''}) — ${schedule.length} total games, ${pending.length} pending, concurrency=${concurrency}`,
      );
      log(`[Bench] Shot clock: SELECTING=${tSel / 1000}s | MATCHING=${tMat / 1000}s | BETTING=${tBet / 1000}s`);
      writeCheckpoint('running');

      let cursor = 0;
      const worker = async () => {
        while (cursor < pending.length) {
          const item = pending[cursor++];
          const artifact = await this.playScheduledGame(
            runId,
            normalizedConfig,
            item,
            apiClient,
            registry,
            isExternalApi,
            log,
          );
          store.saveGame(artifact);
          const winner = artifact.players.find((p) => p.placement === 1);
          log(
            `[Bench] Game ${item.gameIndex + 1}/${schedule.length} (rot ${item.seatRotation}) finished in ${artifact.handsPlayed} hands -> Winner: ${winner?.name ?? 'n/a'}`,
          );
          writeCheckpoint('running');
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, pending.length || 1) }, () => worker()));
      const finalSummary = writeCheckpoint('completed');
      log(`[Bench] Run "${runId}" completed! Report saved to ${path.join(store.runDir, 'report.md')}`);
      return finalSummary;
    } catch (err) {
      writeCheckpoint('failed');
      throw err;
    } finally {
      store.close();
      if (embeddedApp) await embeddedApp.close();
    }
  }

  private createAgent(
    contestant: ContestantConfig,
    config: BenchmarkConfig,
    seed: string,
    maxRetries: number,
    registry: HarnessRegistry,
    seatCwd: string,
  ): BenchmarkAgent {
    const harnessId = resolveContestantHarnessId(contestant, config.defaultHarness);
    if (harnessId) {
      const harness = registry.getOrThrow(harnessId);
      const harnessProvider = new HarnessLlmProvider({
        harness,
        contestant,
        config,
        cwd: seatCwd,
      });
      return new LlmBenchmarkAgent(
        contestant,
        harnessProvider,
        maxRetries,
        `${seed}:fallback:${contestant.id}`,
        harnessId,
      );
    }
    return new BotBenchmarkAgent(contestant, `${seed}:bot:${contestant.id}`);
  }

  private async playScheduledGame(
    runId: string,
    config: BenchmarkConfig,
    scheduled: ScheduledGame,
    apiClient: TripleActionApiClient,
    registry: HarnessRegistry,
    isExternalApi: boolean,
    log: (msg: string) => void,
  ): Promise<SavedGameArtifact> {
    const startedAt = new Date().toISOString();
    const maxRetries = config.maxRetries ?? 2;
    const workspaceManager = new SeatWorkspaceManager();

    const created = await apiClient.createGame({
      mode: config.mode,
      variant: config.variant,
      maxPlayers: config.maxPlayers,
      startingChips: config.startingChips,
      maxHands: config.maxHands,
      seed: scheduled.baseSeed,
      autoAdvanceHand: true,
      metadata: {
        runId,
        runName: config.name,
        gameIndex: scheduled.gameIndex,
        seatRotation: scheduled.seatRotation,
        broadcastHoleCards: true,
      },
    });

    const seated: Array<{
      playerId: string;
      playerToken: string;
      seatIndex: number;
      contestant: ContestantConfig;
      harnessId?: string;
      agent: BenchmarkAgent;
    }> = [];

    try {
      for (let seatIdx = 0; seatIdx < scheduled.lineup.length; seatIdx++) {
        const contestant = scheduled.lineup[seatIdx];
        const harnessId = resolveContestantHarnessId(contestant, config.defaultHarness);
        const seatCwd = workspaceManager.createSeatWorkspace(created.gameId, seatIdx);
        const joined = await apiClient.addPlayer(created.gameId, created.adminToken, {
          name: contestant.name,
          kind: 'api', // Benchmark runner controls every seat via REST API so all traces are captured uniformly!
          seatIndex: seatIdx,
          metadata: {
            contestantId: contestant.id,
            model: contestant.model ?? contestant.type,
            type: contestant.type,
            ...(harnessId ? { harness: harnessId } : {}),
          },
        });
        seated.push({
          playerId: joined.playerId,
          playerToken: joined.playerToken,
          seatIndex: joined.seatIndex,
          contestant,
          harnessId,
          agent: this.createAgent(
            contestant,
            config,
            `${scheduled.baseSeed}:g${scheduled.gameIndex}`,
            maxRetries,
            registry,
            seatCwd,
          ),
        });
      }

    await apiClient.startGame(created.gameId, created.adminToken, {
      preserveSeatOrder: true,
      dealerSeatIndex: scheduled.dealerSeatIndex,
    });

    const traces: DecisionTrace[] = [];
    let cachedHands: HandRecord[] = [];
    let lastKnownHandCount = 0;
    let guard = 0;

    while (guard < 2000) {
      guard += 1;
      const spec = await apiClient.getSpectatorState(created.gameId);
      if (spec.phase === 'ENDED') break;

      if (spec.handNumber > lastKnownHandCount) {
        cachedHands = await apiClient.getHands(created.gameId);
        lastKnownHandCount = spec.handNumber;
        const latest = cachedHands[cachedHands.length - 1];
        if (latest && isExternalApi) {
          const stackLine = Object.values(latest.players)
            .map((p) => `${p.name}:${p.chipsAfter}`)
            .join(' | ');
          log(`[Live] Game #${scheduled.gameIndex + 1} Hand #${latest.handNumber} (base=${latest.payoutBase}) -> ${stackLine}`);
        }
      }

      const timeouts: PhaseTimeoutsMs = {
        SELECTING: config.timeoutsMs?.SELECTING ?? DEFAULT_PHASE_TIMEOUTS_MS.SELECTING,
        MATCHING: config.timeoutsMs?.MATCHING ?? DEFAULT_PHASE_TIMEOUTS_MS.MATCHING,
        BETTING: config.timeoutsMs?.BETTING ?? DEFAULT_PHASE_TIMEOUTS_MS.BETTING,
      };

      const runDecisionWithLiveTelemetry = async (
        seat: (typeof seated)[number],
        view: Awaited<ReturnType<TripleActionApiClient['getPlayerState']>>,
      ) => {
        const phaseTimeoutMs =
          view.phase === 'SELECTING'
            ? timeouts.SELECTING
            : view.phase === 'MATCHING'
              ? timeouts.MATCHING
              : view.phase === 'BETTING'
                ? timeouts.BETTING
                : undefined;

        if (isExternalApi) {
          await apiClient
            .setThinking(created.gameId, created.adminToken, {
              playerId: seat.playerId,
              thinking: true,
              phase: view.phase,
              model: seat.contestant.model ?? seat.contestant.type,
              timeoutMs: phaseTimeoutMs,
            })
            .catch(() => {});
        }
        try {
          const result = await seat.agent.decide({
            view,
            recentHands: cachedHands,
            timeoutLimitMs: phaseTimeoutMs,
            submitAttempt: async (action: GameAction) => {
              try {
                const nextView = await apiClient.submitAction(
                  created.gameId,
                  seat.playerId,
                  seat.playerToken,
                  action,
                );
                return { ok: true, view: nextView };
              } catch (err) {
                if (err instanceof ApiClientError) {
                  return { ok: false, errorMessage: `${err.error.code}: ${err.error.message}` };
                }
                throw err;
              }
            },
          });
          if (result.trace.timedOut) {
            log(`[Timeout] ${seat.contestant.name} exceeded ${phaseTimeoutMs}ms in ${view.phase} (Hand #${view.handNumber + 1}) -> auto-fallback`);
          }
          if (isExternalApi) {
            await apiClient
              .recordTrace(created.gameId, created.adminToken, result.trace as unknown as Record<string, unknown>)
              .catch(() => {});
          }
          return result;
        } finally {
          if (isExternalApi) {
            await apiClient
              .setThinking(created.gameId, created.adminToken, {
                playerId: seat.playerId,
                thinking: false,
              })
              .catch(() => {});
          }
        }
      };

      if (spec.phase === 'SELECTING' || spec.phase === 'MATCHING') {
        // Simultaneous phases: query all players who can act in parallel!
        const actionable = await Promise.all(
          seated.map(async (seat) => {
            const view = await apiClient.getPlayerState(created.gameId, seat.playerId, seat.playerToken);
            return view.legalActions.canAct ? { seat, view } : null;
          }),
        );
        const ready = actionable.filter((x): x is NonNullable<typeof x> => x !== null);
        if (ready.length === 0) continue;

        const results = await Promise.all(
          ready.map(({ seat, view }) => runDecisionWithLiveTelemetry(seat, view)),
        );
        for (const r of results) traces.push(r.trace);
      } else if (spec.phase === 'BETTING') {
        // Sequential turn-based betting
        const activeSeat = seated.find((s) => s.playerId === spec.activePlayerId);
        if (!activeSeat) break;
        const view = await apiClient.getPlayerState(created.gameId, activeSeat.playerId, activeSeat.playerToken);
        if (!view.legalActions.canAct) continue;

        const res = await runDecisionWithLiveTelemetry(activeSeat, view);
        traces.push(res.trace);
      } else if (spec.phase === 'PAYOUT') {
        await apiClient.advanceToNextHand(created.gameId, created.adminToken);
      }
    }

    const finalState = await apiClient.getAdminState(created.gameId, created.adminToken);
    const hands = await apiClient.getHands(created.gameId);
    if (!isExternalApi) {
      await apiClient.deleteGame(created.gameId, created.adminToken);
    }

    // Build final player summaries & placements
    const playersSummary: SavedGamePlayerSummary[] = [];
    if (config.mode === 'SIT_N_GO' && finalState.sitAndGo && finalState.sitAndGo.finalStandings.length > 0) {
      for (const standing of finalState.sitAndGo.finalStandings) {
        const seat = seated.find((s) => s.playerId === standing.playerId)!;
        const pState = finalState.players[standing.playerId];
        playersSummary.push({
          playerId: standing.playerId,
          contestantId: seat.contestant.id,
          name: seat.contestant.name,
          model: seat.contestant.model ?? seat.contestant.type,
          ...(seat.harnessId ? { harness: seat.harnessId } : {}),
          seatIndex: seat.seatIndex,
          startingChips: pState.startingChips,
          endingChips: Math.round(pState.chips),
          netChips: Math.round(pState.chips - pState.startingChips),
          placement: standing.placement,
          sngPoints: standing.points,
        });
      }
    } else {
      const sorted = [...seated].sort(
        (a, b) => finalState.players[b.playerId].chips - finalState.players[a.playerId].chips,
      );
      sorted.forEach((seat, idx) => {
        const pState = finalState.players[seat.playerId];
        const placement = idx + 1;
        playersSummary.push({
          playerId: seat.playerId,
          contestantId: seat.contestant.id,
          name: seat.contestant.name,
          model: seat.contestant.model ?? seat.contestant.type,
          ...(seat.harnessId ? { harness: seat.harnessId } : {}),
          seatIndex: seat.seatIndex,
          startingChips: pState.startingChips,
          endingChips: Math.round(pState.chips),
          netChips: Math.round(pState.chips - pState.startingChips),
          placement,
          sngPoints: getSngPlacementPoints(placement, placement === 1),
        });
      });
    }

    playersSummary.sort((a, b) => a.placement - b.placement);

      return {
        runId,
        gameIndex: scheduled.gameIndex,
        gameId: created.gameId,
        baseSeed: scheduled.baseSeed,
        seed: created.seed,
        seatRotation: scheduled.seatRotation,
        mode: config.mode,
        variant: config.variant,
        handsPlayed: hands.length,
        startedAt,
        completedAt: new Date().toISOString(),
        players: playersSummary,
        hands,
        traces,
      };
    } finally {
      await Promise.all(seated.map((s) => s.agent.cleanup?.().catch(() => {})));
      workspaceManager.cleanupAll();
    }
  }
}

function slugify(str: string): string {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'bench-run';
}
