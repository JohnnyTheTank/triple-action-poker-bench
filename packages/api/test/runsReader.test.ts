import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { computeGlobalLeaderboard } from '../src/runsReader.js';

describe('runsReader harness aggregation', () => {
  it('treats harness contestants as real LLMs, separates same model across harnesses, and supports harness filter', () => {
    const tmpRuns = fs.mkdtempSync(path.join(os.tmpdir(), 'tap-runs-reader-'));
    try {
      const makeMetric = (overrides: Record<string, unknown>) => ({
        contestantId: 'c1',
        name: 'Claude Opus 5.5 (High)',
        model: 'anthropic/claude-opus-5.5',
        type: 'harness',
        harness: 'claude-code',
        gamesPlayed: 1,
        handsPlayed: 10,
        wins: 1,
        top2Finishes: 1,
        winRate: 1,
        top2Rate: 1,
        avgPlacement: 1,
        totalSngPoints: 4,
        avgSngPoints: 4,
        rating: 1512,
        totalNetChips: 120,
        netUnitsPer100Hands: 1200,
        netUnitsCi95Low: 800,
        netUnitsCi95High: 1600,
        matchingOptimalityPct: 90,
        doubleCount: 2,
        doubleWinRate: 50,
        foldCount: 1,
        foldedBestHandCount: 0,
        foldedBestHandRate: 0,
        scoopCount: 1,
        won72Count: 0,
        mysteryBoardsPlayed: 1,
        mysteryWinRate: 100,
        totalDecisions: 30,
        firstTryValidRate: 100,
        retryRate: 0,
        fallbackRate: 0,
        timeoutCount: 0,
        timeoutRate: 0,
        p50LatencyMs: 3000,
        p95LatencyMs: 5000,
        totalTokens: 10000,
        totalCostUsd: 0.2,
        costPer100HandsUsd: 2,
        ...overrides,
      });

      const run1Dir = path.join(tmpRuns, 'run-harness');
      fs.mkdirSync(run1Dir, { recursive: true });
      fs.writeFileSync(
        path.join(run1Dir, 'summary.json'),
        JSON.stringify({
          runId: 'run-harness',
          name: 'Harness Run',
          createdAt: '2026-12-04T12:00:00Z',
          updatedAt: '2026-12-04T12:05:00Z',
          status: 'completed',
          gamesCompleted: 1,
          totalGames: 1,
          totalHandsPlayed: 10,
          totalCostUsd: 0.2,
          config: {
            mode: 'CASH',
            variant: 'normal',
            contestants: [
              { id: 'c1', name: 'Claude Opus 5.5 (High)', type: 'harness', harness: 'claude-code', model: 'anthropic/claude-opus-5.5', reasoningEffort: 'high' },
              { id: 'c2', name: 'GPT-6.2 Astra (High)', type: 'harness', harness: 'opencode', model: 'openai/gpt-6.2-astra', reasoningEffort: 'high' },
            ],
          },
          leaderboard: [
            makeMetric({ contestantId: 'c1', harness: 'claude-code', netUnitsPer100Hands: 1200 }),
            makeMetric({
              contestantId: 'c2',
              name: 'GPT-6.2 Astra (High)',
              model: 'openai/gpt-6.2-astra',
              harness: 'opencode',
              netUnitsPer100Hands: -400,
              totalNetChips: -40,
            }),
          ],
          games: [],
        }),
      );

      const run2Dir = path.join(tmpRuns, 'run-legacy-openrouter');
      fs.mkdirSync(run2Dir, { recursive: true });
      fs.writeFileSync(
        path.join(run2Dir, 'summary.json'),
        JSON.stringify({
          runId: 'run-legacy-openrouter',
          name: 'Legacy OR Run',
          createdAt: '2026-12-04T11:00:00Z',
          updatedAt: '2026-12-04T11:05:00Z',
          status: 'completed',
          gamesCompleted: 1,
          totalGames: 1,
          totalHandsPlayed: 10,
          totalCostUsd: 0.3,
          config: {
            mode: 'CASH',
            variant: 'normal',
            contestants: [
              { id: 'c1', name: 'Claude Opus 5.5 (High)', type: 'openrouter', model: 'anthropic/claude-opus-5.5', reasoningEffort: 'high' },
            ],
          },
          leaderboard: [
            makeMetric({ contestantId: 'c1', type: 'openrouter', harness: undefined, netUnitsPer100Hands: 500 }),
          ],
          games: [],
        }),
      );

      const all = computeGlobalLeaderboard(tmpRuns, { mode: 'CASH', includeMock: false });
      assert.equal(all.totalRuns, 2);
      assert.equal(all.leaderboard.length, 3);
      const keys = all.leaderboard.map((e) => e.canonicalKey);
      assert.ok(keys.includes('claude-code:anthropic/claude-opus-5.5@high'));
      assert.ok(keys.includes('openrouter:anthropic/claude-opus-5.5@high'));
      assert.ok(keys.includes('opencode:openai/gpt-6.2-astra@high'));

      const onlyClaudeCode = computeGlobalLeaderboard(tmpRuns, { mode: 'CASH', harness: 'claude-code' });
      assert.equal(onlyClaudeCode.leaderboard.length, 1);
      assert.equal(onlyClaudeCode.leaderboard[0].harness, 'claude-code');
    } finally {
      fs.rmSync(tmpRuns, { recursive: true, force: true });
    }
  });
});
