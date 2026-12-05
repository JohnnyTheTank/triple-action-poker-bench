import fs from 'node:fs';
import path from 'node:path';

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
  totalHandsPlayed: number;
  totalCostUsd: number;
  isMockOnly: boolean;
  contestants: string[];
  topModel: string | null;
}

interface StoredContestantMetric {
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

interface StoredRunSummary {
  runId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  status: string;
  config?: {
    mode?: string;
    variant?: string;
    contestants?: Array<{
      id: string;
      name: string;
      type: string;
      harness?: string;
      model?: string;
      reasoningEffort?: string;
    }>;
  };
  gamesCompleted: number;
  totalGames: number;
  totalHandsPlayed?: number;
  totalCostUsd?: number;
  leaderboard?: StoredContestantMetric[];
  games?: Array<{
    gameIndex: number;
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

export interface AggregatedModelMetrics extends StoredContestantMetric {
  canonicalKey: string;
  runsCount: number;
  runIds: string[];
}

export interface GlobalLeaderboardResult {
  totalRuns: number;
  totalGames: number;
  totalHands: number;
  totalCostUsd: number;
  includedRunIds: string[];
  leaderboard: AggregatedModelMetrics[];
}

function readAllRawSummaries(runsDir: string): StoredRunSummary[] {
  if (!fs.existsSync(runsDir)) return [];
  const entries = fs.readdirSync(runsDir, { withFileTypes: true });
  const results: StoredRunSummary[] = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const summaryPath = path.join(runsDir, entry.name, 'summary.json');
    if (!fs.existsSync(summaryPath)) continue;
    try {
      const raw = JSON.parse(fs.readFileSync(summaryPath, 'utf8')) as StoredRunSummary;
      results.push({ ...raw, runId: raw.runId ?? entry.name });
    } catch {
      // Skip unreadable summary
    }
  }
  return results;
}

function isSmokeOrMockRun(run: StoredRunSummary): boolean {
  const contestants = run.config?.contestants ?? [];
  if (contestants.length === 0) return false;
  const hasRealLlm = contestants.some((c) => c.type === 'openrouter' || c.type === 'harness');
  return !hasRealLlm;
}

export function listSavedRuns(runsDir: string): RunListEntry[] {
  const rawRuns = readAllRawSummaries(runsDir);
  return rawRuns
    .map((raw) => {
      const leaderboard = Array.isArray(raw.leaderboard) ? raw.leaderboard : [];
      return {
        runId: raw.runId,
        name: raw.name ?? raw.runId,
        createdAt: raw.createdAt ?? '',
        updatedAt: raw.updatedAt ?? raw.createdAt ?? '',
        status: raw.status ?? 'completed',
        mode: raw.config?.mode ?? 'SIT_N_GO',
        variant: raw.config?.variant ?? 'normal',
        gamesCompleted: raw.gamesCompleted ?? 0,
        totalGames: raw.totalGames ?? 0,
        totalHandsPlayed: raw.totalHandsPlayed ?? 0,
        totalCostUsd: raw.totalCostUsd ?? 0,
        isMockOnly: isSmokeOrMockRun(raw),
        contestants: (raw.config?.contestants ?? []).map((c) => c.name ?? c.id ?? 'unknown'),
        topModel: leaderboard[0]?.name ?? null,
      };
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function readSavedRun(runsDir: string, runId: string): Record<string, unknown> | null {
  const safeId = path.basename(runId);
  const summaryPath = path.join(runsDir, safeId, 'summary.json');
  if (!fs.existsSync(summaryPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(summaryPath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function readSavedRunGame(
  runsDir: string,
  runId: string,
  gameIndex: number,
): Record<string, unknown> | null {
  const safeId = path.basename(runId);
  const gamePath = path.join(runsDir, safeId, 'games', `game-${String(gameIndex).padStart(4, '0')}.json`);
  if (!fs.existsSync(gamePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(gamePath, 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function deleteSavedRun(runsDir: string, runId: string): boolean {
  const safeId = path.basename(runId);
  if (!safeId || safeId === '.' || safeId === '..') return false;
  const targetDir = path.join(runsDir, safeId);
  if (!fs.existsSync(targetDir)) return false;
  fs.rmSync(targetDir, { recursive: true, force: true });
  return true;
}

function resolveStoredHarness(
  metric: StoredContestantMetric,
  contestantCfg?: { model?: string; reasoningEffort?: string; type?: string; harness?: string },
): string | undefined {
  const type = contestantCfg?.type ?? metric.type;
  if (type === 'heuristic_bot' || type === 'random_bot' || type === 'mock_llm') return undefined;
  if (metric.harness) return metric.harness;
  if (contestantCfg?.harness && contestantCfg.harness !== 'auto') return contestantCfg.harness;
  if (type === 'openrouter') return 'openrouter';
  // Infer default auto-routing if an older/partial config omitted resolved harness
  const m = (contestantCfg?.model ?? metric.model ?? '').toLowerCase();
  if (m.startsWith('anthropic/') || m.startsWith('claude-')) return 'claude-code';
  if (m.startsWith('google/') || m.startsWith('gemini-')) return 'antigravity';
  return 'opencode';
}

function buildCanonicalKey(
  metric: StoredContestantMetric,
  contestantCfg?: { model?: string; reasoningEffort?: string; type?: string; harness?: string },
): string {
  const type = contestantCfg?.type ?? metric.type;
  if (type === 'heuristic_bot') return 'bot:heuristic_bot';
  if (type === 'random_bot') return 'bot:random_bot';
  const model = contestantCfg?.model ?? metric.model;
  const effort = contestantCfg?.reasoningEffort;
  const harness = resolveStoredHarness(metric, contestantCfg);
  const base = effort ? `${model}@${effort}` : model;
  return harness ? `${harness}:${base}` : base;
}

export function computeGlobalLeaderboard(
  runsDir: string,
  filters: { includeMock?: boolean; mode?: string; variant?: string; harness?: string } = {},
): GlobalLeaderboardResult {
  const includeMock = filters.includeMock ?? false;
  const allRuns = readAllRawSummaries(runsDir)
    .filter((r) => (r.gamesCompleted ?? 0) > 0)
    .filter((r) => includeMock || !isSmokeOrMockRun(r))
    .filter((r) => !filters.mode || filters.mode === 'ALL' || r.config?.mode === filters.mode)
    .filter((r) => !filters.variant || filters.variant === 'ALL' || r.config?.variant === filters.variant)
    .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? ''));

  interface Acc {
    canonicalKey: string;
    contestantId: string;
    name: string;
    model: string;
    type: string;
    harness?: string;
    runIds: Set<string>;
    gamesPlayed: number;
    handsPlayed: number;
    wins: number;
    top2Finishes: number;
    placementWeightedSum: number;
    totalSngPoints: number;
    totalNetChips: number;
    netUnitsWeightedSum: number;
    ciLowWeightedSum: number;
    ciHighWeightedSum: number;
    matchOptWeightedSum: number;
    doubleCount: number;
    doubleWins: number;
    foldCount: number;
    foldedBestHandCount: number;
    scoopCount: number;
    won72Count: number;
    mysteryBoardsPlayed: number;
    mysteryWins: number;
    totalDecisions: number;
    firstTryValidCount: number;
    retryCount: number;
    fallbackCount: number;
    timeoutCount: number;
    p50LatencyWeightedSum: number;
    p95LatencyWeightedSum: number;
    totalTokens: number;
    totalCostUsd: number;
  }

  const accMap = new Map<string, Acc>();
  const runContestantToKey = new Map<string, Map<string, string>>();

  let totalGames = 0;
  let totalHands = 0;
  let totalCostUsd = 0;

  for (const run of allRuns) {
    totalGames += run.gamesCompleted ?? 0;
    totalHands += run.totalHandsPlayed ?? 0;
    totalCostUsd += run.totalCostUsd ?? 0;

    const cfgById = new Map((run.config?.contestants ?? []).map((c) => [c.id, c]));
    const localMap = new Map<string, string>();
    runContestantToKey.set(run.runId, localMap);

    for (const m of run.leaderboard ?? []) {
      const cfg = cfgById.get(m.contestantId);
      const harness = resolveStoredHarness(m, cfg);
      const key = buildCanonicalKey(m, cfg);
      localMap.set(m.contestantId, key);

      if (!includeMock && (m.type === 'mock_llm' || m.type === 'random_bot')) continue;
      if (filters.harness && filters.harness !== 'ALL' && harness !== filters.harness) continue;

      let acc = accMap.get(key);
      if (!acc) {
        acc = {
          canonicalKey: key,
          contestantId: m.contestantId,
          name: m.name,
          model: m.model,
          type: m.type,
          ...(harness ? { harness } : {}),
          runIds: new Set(),
          gamesPlayed: 0,
          handsPlayed: 0,
          wins: 0,
          top2Finishes: 0,
          placementWeightedSum: 0,
          totalSngPoints: 0,
          totalNetChips: 0,
          netUnitsWeightedSum: 0,
          ciLowWeightedSum: 0,
          ciHighWeightedSum: 0,
          matchOptWeightedSum: 0,
          doubleCount: 0,
          doubleWins: 0,
          foldCount: 0,
          foldedBestHandCount: 0,
          scoopCount: 0,
          won72Count: 0,
          mysteryBoardsPlayed: 0,
          mysteryWins: 0,
          totalDecisions: 0,
          firstTryValidCount: 0,
          retryCount: 0,
          fallbackCount: 0,
          timeoutCount: 0,
          p50LatencyWeightedSum: 0,
          p95LatencyWeightedSum: 0,
          totalTokens: 0,
          totalCostUsd: 0,
        };
        accMap.set(key, acc);
      }

      acc.runIds.add(run.runId);
      acc.gamesPlayed += m.gamesPlayed;
      acc.handsPlayed += m.handsPlayed;
      acc.wins += m.wins;
      acc.top2Finishes += m.top2Finishes;
      acc.placementWeightedSum += m.avgPlacement * m.gamesPlayed;
      acc.totalSngPoints += m.totalSngPoints;
      acc.totalNetChips += m.totalNetChips;
      acc.netUnitsWeightedSum += m.netUnitsPer100Hands * m.handsPlayed;
      acc.ciLowWeightedSum += m.netUnitsCi95Low * m.handsPlayed;
      acc.ciHighWeightedSum += m.netUnitsCi95High * m.handsPlayed;
      acc.matchOptWeightedSum += m.matchingOptimalityPct * m.handsPlayed;
      acc.doubleCount += m.doubleCount;
      acc.doubleWins += (m.doubleWinRate / 100) * m.doubleCount;
      acc.foldCount += m.foldCount;
      acc.foldedBestHandCount += m.foldedBestHandCount;
      acc.scoopCount += m.scoopCount;
      acc.won72Count += m.won72Count;
      acc.mysteryBoardsPlayed += m.mysteryBoardsPlayed;
      acc.mysteryWins += (m.mysteryWinRate / 100) * m.mysteryBoardsPlayed;
      acc.totalDecisions += m.totalDecisions;
      acc.firstTryValidCount += (m.firstTryValidRate / 100) * m.totalDecisions;
      acc.retryCount += (m.retryRate / 100) * m.totalDecisions;
      acc.fallbackCount += (m.fallbackRate / 100) * m.totalDecisions;
      acc.timeoutCount += m.timeoutCount ?? Math.round(((m.timeoutRate ?? 0) / 100) * m.totalDecisions);
      acc.p50LatencyWeightedSum += m.p50LatencyMs * m.totalDecisions;
      acc.p95LatencyWeightedSum += m.p95LatencyMs * m.totalDecisions;
      acc.totalTokens += m.totalTokens;
      acc.totalCostUsd += m.totalCostUsd;
    }
  }

  // Compute global Multiplayer Elo across all games from all included runs
  const ratings = new Map<string, number>();
  for (const key of accMap.keys()) ratings.set(key, 1500);

  const K = 24;
  for (const run of allRuns) {
    const localMap = runContestantToKey.get(run.runId);
    if (!localMap) continue;
    for (const game of run.games ?? []) {
      const participants = (game.standings ?? [])
        .map((s) => ({ key: localMap.get(s.contestantId), placement: s.placement }))
        .filter((x): x is { key: string; placement: number } => Boolean(x.key && ratings.has(x.key)));

      const n = participants.length;
      if (n < 2) continue;
      const deltas = new Map<string, number>();
      for (const p of participants) deltas.set(p.key, 0);

      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const a = participants[i];
          const b = participants[j];
          if (a.key === b.key) continue;
          const rA = ratings.get(a.key) ?? 1500;
          const rB = ratings.get(b.key) ?? 1500;
          const expectedA = 1 / (1 + Math.pow(10, (rB - rA) / 400));
          const scoreA = a.placement < b.placement ? 1 : a.placement > b.placement ? 0 : 0.5;
          const scaledK = K / (n - 1);
          deltas.set(a.key, (deltas.get(a.key) ?? 0) + scaledK * (scoreA - expectedA));
          deltas.set(b.key, (deltas.get(b.key) ?? 0) + scaledK * ((1 - scoreA) - (1 - expectedA)));
        }
      }
      for (const [k, d] of deltas.entries()) {
        ratings.set(k, (ratings.get(k) ?? 1500) + d);
      }
    }
  }

  const leaderboard: AggregatedModelMetrics[] = Array.from(accMap.values())
    .map((a) => ({
      canonicalKey: a.canonicalKey,
      contestantId: a.contestantId,
      name: a.name,
      model: a.model,
      type: a.type,
      ...(a.harness ? { harness: a.harness } : {}),
      runsCount: a.runIds.size,
      runIds: Array.from(a.runIds),
      gamesPlayed: a.gamesPlayed,
      handsPlayed: a.handsPlayed,
      wins: a.wins,
      top2Finishes: a.top2Finishes,
      winRate: a.gamesPlayed > 0 ? a.wins / a.gamesPlayed : 0,
      top2Rate: a.gamesPlayed > 0 ? a.top2Finishes / a.gamesPlayed : 0,
      avgPlacement: a.gamesPlayed > 0 ? a.placementWeightedSum / a.gamesPlayed : 0,
      totalSngPoints: a.totalSngPoints,
      avgSngPoints: a.gamesPlayed > 0 ? a.totalSngPoints / a.gamesPlayed : 0,
      rating: Math.round(ratings.get(a.canonicalKey) ?? 1500),
      totalNetChips: Math.round(a.totalNetChips),
      netUnitsPer100Hands: a.handsPlayed > 0 ? round2(a.netUnitsWeightedSum / a.handsPlayed) : 0,
      netUnitsCi95Low: a.handsPlayed > 0 ? round2(a.ciLowWeightedSum / a.handsPlayed) : 0,
      netUnitsCi95High: a.handsPlayed > 0 ? round2(a.ciHighWeightedSum / a.handsPlayed) : 0,
      matchingOptimalityPct: a.handsPlayed > 0 ? round2(a.matchOptWeightedSum / a.handsPlayed) : 0,
      doubleCount: a.doubleCount,
      doubleWinRate: a.doubleCount > 0 ? round2((a.doubleWins / a.doubleCount) * 100) : 0,
      foldCount: a.foldCount,
      foldedBestHandCount: a.foldedBestHandCount,
      foldedBestHandRate: a.foldCount > 0 ? round2((a.foldedBestHandCount / a.foldCount) * 100) : 0,
      scoopCount: a.scoopCount,
      won72Count: a.won72Count,
      mysteryBoardsPlayed: a.mysteryBoardsPlayed,
      mysteryWinRate: a.mysteryBoardsPlayed > 0 ? round2((a.mysteryWins / a.mysteryBoardsPlayed) * 100) : 0,
      totalDecisions: a.totalDecisions,
      firstTryValidRate: a.totalDecisions > 0 ? round2((a.firstTryValidCount / a.totalDecisions) * 100) : 100,
      retryRate: a.totalDecisions > 0 ? round2((a.retryCount / a.totalDecisions) * 100) : 0,
      fallbackRate: a.totalDecisions > 0 ? round2((a.fallbackCount / a.totalDecisions) * 100) : 0,
      timeoutCount: a.timeoutCount,
      timeoutRate: a.totalDecisions > 0 ? round2((a.timeoutCount / a.totalDecisions) * 100) : 0,
      p50LatencyMs: a.totalDecisions > 0 ? Math.round(a.p50LatencyWeightedSum / a.totalDecisions) : 0,
      p95LatencyMs: a.totalDecisions > 0 ? Math.round(a.p95LatencyWeightedSum / a.totalDecisions) : 0,
      totalTokens: a.totalTokens,
      totalCostUsd: round4(a.totalCostUsd),
      costPer100HandsUsd: a.handsPlayed > 0 ? round4((a.totalCostUsd / a.handsPlayed) * 100) : 0,
    }))
    .sort((a, b) =>
      filters.mode === 'CASH'
        ? b.netUnitsPer100Hands - a.netUnitsPer100Hands || b.totalNetChips - a.totalNetChips || b.rating - a.rating
        : b.rating - a.rating || b.avgSngPoints - a.avgSngPoints || b.netUnitsPer100Hands - a.netUnitsPer100Hands,
    );

  return {
    totalRuns: allRuns.length,
    totalGames,
    totalHands,
    totalCostUsd: round4(totalCostUsd),
    includedRunIds: allRuns.map((r) => r.runId),
    leaderboard,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
