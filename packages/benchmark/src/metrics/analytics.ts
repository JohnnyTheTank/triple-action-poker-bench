import {
  EquityCalculator,
  HandEvaluator,
  SeededRng,
  is72Pocket,
  type BoardId,
  type HandIndex,
  type HandRecord,
} from '@tap-bench/engine';
import type { HarnessId } from '../harnesses/types.js';
import { resolveContestantHarnessId } from '../harnesses/registry.js';
import type { ContestantConfig, ContestantMetrics, SavedGameArtifact } from '../types.js';

const PERMUTATIONS: readonly [HandIndex, HandIndex, HandIndex][] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function bootstrapMeanCi95(values: number[], seed = 'bootstrap-ci', resamples = 400): [number, number] {
  if (values.length === 0) return [0, 0];
  if (values.length === 1) return [values[0], values[0]];
  const rng = new SeededRng(seed);
  const means: number[] = [];
  const n = values.length;
  for (let r = 0; r < resamples; r++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += values[rng.nextInt(n)];
    }
    means.push(sum / n);
  }
  means.sort((a, b) => a - b);
  return [percentile(means, 2.5), percentile(means, 97.5)];
}

/**
 * Evaluates ex-ante Matching Optimality: compares the player's chosen 1:1 permutation
 * against the best of the 6 permutations using Monte Carlo equity on the dealt initial boards.
 */
function computeMatchingOptimalityForHand(
  hand: HandRecord,
  playerId: string,
  rng: SeededRng,
): number {
  const p = hand.players[playerId];
  if (!p || p.pocketHands.length !== 3 || hand.initialBoards.length !== 3) return 1;

  // Compute equity matrix eq[handIdx][boardId]
  const eq: number[][] = [
    [0, 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ];

  for (let hIdx = 0; hIdx < 3; hIdx++) {
    for (let bId = 0; bId < 3; bId++) {
      const board = hand.initialBoards[bId];
      // For Mystery Board, cards are unknown ex-ante -> evaluate preflop (empty board)
      const knownCards = board.isMystery ? [] : board.cards;
      const weight = board.isMystery ? 2.0 : 1.0;
      const { equity } = EquityCalculator.calculateEquity(p.pocketHands[hIdx], knownCards, 40, rng);
      eq[hIdx][bId] = equity * weight;
    }
  }

  let bestScore = -Infinity;
  let worstScore = Infinity;
  let chosenScore = 0;

  for (const perm of PERMUTATIONS) {
    const score = eq[perm[0]][0] + eq[perm[1]][1] + eq[perm[2]][2];
    if (score > bestScore) bestScore = score;
    if (score < worstScore) worstScore = score;
    if (perm[0] === p.matches[0] && perm[1] === p.matches[1] && perm[2] === p.matches[2]) {
      chosenScore = score;
    }
  }

  if (bestScore <= worstScore + 1e-6) return 1;
  return Math.max(0, Math.min(1, (chosenScore - worstScore) / (bestScore - worstScore)));
}

/**
 * Multiplayer pairwise Elo across co-seated games (ideal for 2-5 player SNG & Cash).
 */
function computeMultiplayerRatings(
  contestantIds: string[],
  games: readonly SavedGameArtifact[],
): Map<string, number> {
  const ratings = new Map<string, number>();
  for (const id of contestantIds) ratings.set(id, 1500);

  const K = 24;
  for (const game of games) {
    const participants = game.players;
    const n = participants.length;
    if (n < 2) continue;

    const deltas = new Map<string, number>();
    for (const p of participants) deltas.set(p.contestantId, 0);

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = participants[i];
        const b = participants[j];
        if (a.contestantId === b.contestantId) continue;

        const rA = ratings.get(a.contestantId) ?? 1500;
        const rB = ratings.get(b.contestantId) ?? 1500;
        const expectedA = 1 / (1 + Math.pow(10, (rB - rA) / 400));

        let scoreA = 0.5;
        if (a.placement < b.placement) scoreA = 1;
        else if (a.placement > b.placement) scoreA = 0;

        const scaledK = K / (n - 1);
        deltas.set(a.contestantId, (deltas.get(a.contestantId) ?? 0) + scaledK * (scoreA - expectedA));
        deltas.set(b.contestantId, (deltas.get(b.contestantId) ?? 0) + scaledK * ((1 - scoreA) - (1 - expectedA)));
      }
    }

    for (const [cid, delta] of deltas.entries()) {
      ratings.set(cid, (ratings.get(cid) ?? 1500) + delta);
    }
  }

  return ratings;
}

export function computeBenchmarkMetrics(
  contestants: readonly ContestantConfig[],
  games: readonly SavedGameArtifact[],
  options: { computeMatchingOracle?: boolean; mode?: 'CASH' | 'SIT_N_GO'; defaultHarness?: HarnessId | 'auto' } = {},
): ContestantMetrics[] {
  const computeOracle = options.computeMatchingOracle ?? true;
  const oracleRng = new SeededRng('matching-oracle-v1');
  const ratings = computeMultiplayerRatings(
    contestants.map((c) => c.id),
    games,
  );

  const metrics: ContestantMetrics[] = contestants.map((c) => {
    let gamesPlayed = 0;
    let handsPlayed = 0;
    let wins = 0;
    let top2Finishes = 0;
    let placementSum = 0;
    let totalSngPoints = 0;
    let totalNetChips = 0;
    const perHandNormalizedUnits: number[] = [];

    const matchingOptScores: number[] = [];
    let doubleCount = 0;
    let doubleWins = 0;
    let foldCount = 0;
    let foldedBestHandCount = 0;
    let scoopCount = 0;
    let won72Count = 0;
    let mysteryBoardsPlayed = 0;
    let mysteryBoardsWon = 0;

    let totalDecisions = 0;
    let firstTryValid = 0;
    let totalRetries = 0;
    let totalFallbacks = 0;
    let totalTimeouts = 0;
    const latencies: number[] = [];
    let totalTokens = 0;
    let totalCostUsd = 0;

    for (const game of games) {
      const seatEntry = game.players.find((p) => p.contestantId === c.id);
      if (!seatEntry) continue;

      gamesPlayed += 1;
      placementSum += seatEntry.placement;
      totalSngPoints += seatEntry.sngPoints;
      totalNetChips += seatEntry.netChips;
      if (seatEntry.placement === 1) wins += 1;
      if (seatEntry.placement <= 2) top2Finishes += 1;

      const pid = seatEntry.playerId;

      for (const hand of game.hands) {
        const hp = hand.players[pid];
        if (!hp) continue;

        handsPlayed += 1;
        // Normalize by payoutBase so SNG escalating hands and Cash hands are comparable in base units
        const normalizedUnits = hp.netChips / Math.max(1, hand.payoutBase);
        perHandNormalizedUnits.push(normalizedUnits);

        if (hand.scoopPlayerId === pid) scoopCount += 1;

        if (computeOracle) {
          matchingOptScores.push(computeMatchingOptimalityForHand(hand, pid, oracleRng));
        }

        for (const br of hand.boardResults) {
          const bid = br.boardId as BoardId;
          const isWinner = br.winners.includes(pid);

          if (br.wasMystery) {
            mysteryBoardsPlayed += 1;
            if (isWinner) mysteryBoardsWon += 1;
          }

          if (hp.actions.doubles.includes(bid) && hp.actions.fold !== bid) {
            doubleCount += 1;
            if (isWinner) doubleWins += 1;
          }

          if (hp.actions.fold === bid) {
            foldCount += 1;
            // Check if folded hand would have beaten the winning hand!
            const pocket = hp.pocketHands[hp.matches[bid]];
            const evalFolded = HandEvaluator.evaluate(pocket, hand.finalBoards[bid].cards);
            if (br.winners.length > 0) {
              const winPid = br.winners[0];
              const winPocket = hand.players[winPid].pocketHands[hand.players[winPid].matches[bid]];
              const evalWin = HandEvaluator.evaluate(winPocket, hand.finalBoards[bid].cards);
              if (evalFolded.score > evalWin.score) {
                foldedBestHandCount += 1;
              }
            }
          }

          if (isWinner && is72Pocket(hp.pocketHands[hp.matches[bid]])) {
            won72Count += 1;
          }
        }
      }

      for (const trace of game.traces) {
        if (trace.contestantId !== c.id) continue;
        totalDecisions += 1;
        if (trace.attempts === 1 && !trace.usedFallback) firstTryValid += 1;
        totalRetries += trace.retries;
        if (trace.usedFallback) totalFallbacks += 1;
        if (trace.timedOut) totalTimeouts += 1;
        latencies.push(trace.latencyMs);
        totalTokens += trace.totalTokens;
        totalCostUsd += trace.costUsd;
      }
    }

    latencies.sort((a, b) => a - b);
    const meanUnitsPerHand =
      perHandNormalizedUnits.length > 0
        ? perHandNormalizedUnits.reduce((s, v) => s + v, 0) / perHandNormalizedUnits.length
        : 0;
    const [ciLow, ciHigh] = bootstrapMeanCi95(perHandNormalizedUnits, `ci:${c.id}`);

    const avgMatchOpt =
      matchingOptScores.length > 0
        ? matchingOptScores.reduce((s, v) => s + v, 0) / matchingOptScores.length
        : 0;

    const resolvedHarness = resolveContestantHarnessId(c, options.defaultHarness);

    return {
      contestantId: c.id,
      name: c.name,
      model: c.model ?? c.type,
      type: c.type,
      ...(resolvedHarness ? { harness: resolvedHarness } : {}),
      gamesPlayed,
      handsPlayed,
      wins,
      top2Finishes,
      winRate: gamesPlayed > 0 ? wins / gamesPlayed : 0,
      top2Rate: gamesPlayed > 0 ? top2Finishes / gamesPlayed : 0,
      avgPlacement: gamesPlayed > 0 ? placementSum / gamesPlayed : 0,
      totalSngPoints,
      avgSngPoints: gamesPlayed > 0 ? totalSngPoints / gamesPlayed : 0,
      rating: Math.round(ratings.get(c.id) ?? 1500),
      totalNetChips: Math.round(totalNetChips),
      netUnitsPer100Hands: round2(meanUnitsPerHand * 100),
      netUnitsCi95Low: round2(ciLow * 100),
      netUnitsCi95High: round2(ciHigh * 100),
      matchingOptimalityPct: round2(avgMatchOpt * 100),
      doubleCount,
      doubleWinRate: doubleCount > 0 ? round2((doubleWins / doubleCount) * 100) : 0,
      foldCount,
      foldedBestHandCount,
      foldedBestHandRate: foldCount > 0 ? round2((foldedBestHandCount / foldCount) * 100) : 0,
      scoopCount,
      won72Count,
      mysteryBoardsPlayed,
      mysteryWinRate: mysteryBoardsPlayed > 0 ? round2((mysteryBoardsWon / mysteryBoardsPlayed) * 100) : 0,
      totalDecisions,
      firstTryValidRate: totalDecisions > 0 ? round2((firstTryValid / totalDecisions) * 100) : 100,
      retryRate: totalDecisions > 0 ? round2((totalRetries / totalDecisions) * 100) : 0,
      fallbackRate: totalDecisions > 0 ? round2((totalFallbacks / totalDecisions) * 100) : 0,
      timeoutCount: totalTimeouts,
      timeoutRate: totalDecisions > 0 ? round2((totalTimeouts / totalDecisions) * 100) : 0,
      p50LatencyMs: Math.round(percentile(latencies, 50)),
      p95LatencyMs: Math.round(percentile(latencies, 95)),
      totalTokens,
      totalCostUsd: round4(totalCostUsd),
      costPer100HandsUsd: handsPlayed > 0 ? round4((totalCostUsd / handsPlayed) * 100) : 0,
    };
  });

  // Primary sort: Cash ranks by Net Units/100 Hands (EV), SNG ranks by SNG Points & Rating
  if (options.mode === 'CASH') {
    return metrics.sort(
      (a, b) =>
        b.netUnitsPer100Hands - a.netUnitsPer100Hands ||
        b.totalNetChips - a.totalNetChips ||
        b.rating - a.rating,
    );
  }
  return metrics.sort(
    (a, b) =>
      b.avgSngPoints - a.avgSngPoints ||
      b.rating - a.rating ||
      b.netUnitsPer100Hands - a.netUnitsPer100Hands,
  );
}

export function renderMarkdownReport(name: string, mode: string, variant: string, leaderboard: ContestantMetrics[]): string {
  if (mode === 'CASH') {
    const lines: string[] = [
      `# Triple Action Poker Cash Benchmark Report: ${name}`,
      ``,
      `- **Mode**: CASH (${variant})`,
      ``,
      `| Rank | Model / Contestant | Harness | Units/100h (95% CI) | Net Chips | Hands | Match Opt % | Double Win % | Valid 1st % | Timeout % | Cost (USD) |`,
      `| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
    ];
    leaderboard.forEach((m, idx) => {
      lines.push(
        `| ${idx + 1} | **${m.name}** (\`${m.model}\`) | ${m.harness ?? m.type} | ${m.netUnitsPer100Hands >= 0 ? '+' : ''}${m.netUnitsPer100Hands.toFixed(1)} [${m.netUnitsCi95Low.toFixed(1)}, ${m.netUnitsCi95High.toFixed(1)}] | ${m.totalNetChips >= 0 ? '+' : ''}${m.totalNetChips} | ${m.handsPlayed} | ${m.matchingOptimalityPct.toFixed(1)}% | ${m.doubleWinRate.toFixed(1)}% | ${m.firstTryValidRate.toFixed(1)}% | ${m.timeoutRate.toFixed(1)}% | $${m.totalCostUsd.toFixed(4)} |`,
      );
    });
    return lines.join('\n');
  }

  const lines: string[] = [
    `# Triple Action Poker Sit'n'Go Benchmark Report: ${name}`,
    ``,
    `- **Mode**: ${mode} (${variant})`,
    ``,
    `| Rank | Model / Contestant | Harness | Rating | SNG Pts (Avg) | Win % | Avg Place | Units/100h (95% CI) | Match Opt % | Valid 1st % | Timeout % | Cost (USD) |`,
    `| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |`,
  ];

  leaderboard.forEach((m, idx) => {
    lines.push(
      `| ${idx + 1} | **${m.name}** (\`${m.model}\`) | ${m.harness ?? m.type} | ${m.rating} | ${m.totalSngPoints} (${m.avgSngPoints.toFixed(2)}) | ${(m.winRate * 100).toFixed(1)}% | ${m.avgPlacement.toFixed(2)} | ${m.netUnitsPer100Hands >= 0 ? '+' : ''}${m.netUnitsPer100Hands.toFixed(1)} [${m.netUnitsCi95Low.toFixed(1)}, ${m.netUnitsCi95High.toFixed(1)}] | ${m.matchingOptimalityPct.toFixed(1)}% | ${m.firstTryValidRate.toFixed(1)}% | ${m.timeoutRate.toFixed(1)}% | $${m.totalCostUsd.toFixed(4)} |`,
    );
  });

  return lines.join('\n');
}

export function renderCsvReport(leaderboard: ContestantMetrics[]): string {
  const headers = [
    'rank',
    'contestantId',
    'name',
    'model',
    'harness',
    'gamesPlayed',
    'handsPlayed',
    'rating',
    'totalSngPoints',
    'avgSngPoints',
    'winRate',
    'avgPlacement',
    'totalNetChips',
    'netUnitsPer100Hands',
    'matchingOptimalityPct',
    'doubleWinRate',
    'foldedBestHandRate',
    'scoopCount',
    'won72Count',
    'firstTryValidRate',
    'fallbackRate',
    'p50LatencyMs',
    'totalTokens',
    'totalCostUsd',
  ];
  const rows = leaderboard.map((m, idx) =>
    [
      idx + 1,
      m.contestantId,
      `"${m.name.replace(/"/g, '""')}"`,
      `"${m.model.replace(/"/g, '""')}"`,
      `"${(m.harness ?? m.type).replace(/"/g, '""')}"`,
      m.gamesPlayed,
      m.handsPlayed,
      m.rating,
      m.totalSngPoints,
      m.avgSngPoints.toFixed(3),
      m.winRate.toFixed(4),
      m.avgPlacement.toFixed(3),
      m.totalNetChips,
      m.netUnitsPer100Hands,
      m.matchingOptimalityPct,
      m.doubleWinRate,
      m.foldedBestHandRate,
      m.scoopCount,
      m.won72Count,
      m.firstTryValidRate,
      m.fallbackRate,
      m.p50LatencyMs,
      m.totalTokens,
      m.totalCostUsd,
    ].join(','),
  );
  return [headers.join(','), ...rows].join('\n');
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
