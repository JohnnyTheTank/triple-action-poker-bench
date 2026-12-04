import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { GameEngine } from '@tap-bench/engine';
import {
  BenchmarkRunner,
  LlmBenchmarkAgent,
  buildMatchSchedule,
  resolveGameMaxHands,
  type BenchmarkConfig,
  type LlmProvider,
} from '../src/index.js';

describe('Cash handsPerGame validation', () => {
  it('enforces at least 10 hands per game in CASH mode', () => {
    const base: BenchmarkConfig = {
      name: 'Cash Validation',
      mode: 'CASH',
      variant: 'normal',
      maxPlayers: 5,
      seed: 'v',
      duplicateDeals: false,
      baseSeedsCount: 1,
      contestants: ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id, name: id, type: 'random_bot' })),
    };

    assert.throws(() => resolveGameMaxHands({ ...base, handsPerGame: 9 }), /at least 10 hands/i);
    assert.equal(resolveGameMaxHands({ ...base, handsPerGame: 10 }), 10);
    assert.equal(resolveGameMaxHands({ ...base, handsPerGame: 25 }), 25);
  });
});

describe('Duplicate Deal Scheduler', () => {
  it('rotates all 5 contestants across every seat position on identical base seed', () => {
    const config: BenchmarkConfig = {
      name: 'Schedule Test',
      mode: 'SIT_N_GO',
      variant: 'normal',
      maxPlayers: 5,
      seed: 'sched-seed',
      duplicateDeals: true,
      baseSeedsCount: 1,
      contestants: ['A', 'B', 'C', 'D', 'E'].map((id) => ({ id, name: id, type: 'random_bot' })),
    };

    const schedule = buildMatchSchedule(config);
    assert.equal(schedule.length, 5);
    assert.equal(new Set(schedule.map((s) => s.baseSeed)).size, 1);

    // Contestant 'A' must sit in every seat index 0..4 exactly once
    const aSeats = schedule.map((s) => s.lineup.findIndex((c) => c.id === 'A')).sort();
    assert.deepEqual(aSeats, [0, 1, 2, 3, 4]);
  });
});

describe('LlmBenchmarkAgent retry & error feedback loop', () => {
  it('recovers from invalid JSON and rule violations using API error feedback', async () => {
    const engine = new GameEngine({ mode: 'SIT_N_GO', maxPlayers: 3, seed: 'retry-test' });
    engine.addPlayer({ id: 'p1', name: 'LLM' });
    engine.addPlayer({ id: 'p2', name: 'B' });
    engine.addPlayer({ id: 'p3', name: 'C' });
    engine.startGame({ preserveSeatOrder: true, dealerSeatIndex: 0 });

    const view = engine.getPlayerView('p1')!;
    const cards = view.self.hand;

    let call = 0;
    const mockProvider: LlmProvider = {
      async complete() {
        call += 1;
        if (call === 1) {
          return {
            content: 'Sorry, not JSON at all!',
            reasoning: null,
            promptTokens: 100,
            completionTokens: 10,
            totalTokens: 110,
            costUsd: 0.001,
            latencyMs: 50,
          };
        }
        if (call === 2) {
          // Rule violation: duplicate card
          return {
            content: JSON.stringify({
              reasoning: 'oops duplicate',
              type: 'SELECT_HANDS',
              hands: [
                [cards[0], cards[0]],
                [cards[1], cards[2]],
                [cards[3], cards[4]],
              ],
            }),
            reasoning: null,
            promptTokens: 120,
            completionTokens: 40,
            totalTokens: 160,
            costUsd: 0.0015,
            latencyMs: 60,
          };
        }
        return {
          content: JSON.stringify({
            reasoning: 'Fixed valid selection',
            type: 'SELECT_HANDS',
            hands: [
              [cards[0], cards[1]],
              [cards[2], cards[3]],
              [cards[4], cards[5]],
            ],
          }),
          reasoning: 'Internal thinking trace',
          promptTokens: 150,
          completionTokens: 50,
          totalTokens: 200,
          costUsd: 0.002,
          latencyMs: 70,
        };
      },
    };

    const agent = new LlmBenchmarkAgent(
      { id: 'test-llm', name: 'Test LLM', type: 'openrouter', model: 'test/model' },
      mockProvider,
      2,
    );

    const result = await agent.decide({
      view,
      recentHands: [],
      submitAttempt: async (action) => {
        const res = engine.submitAction('p1', action);
        if (res.ok) return { ok: true, view: res.value };
        return { ok: false, errorMessage: `${res.error.code}: ${res.error.message}` };
      },
    });

    assert.equal(result.trace.attempts, 3);
    assert.equal(result.trace.retries, 2);
    assert.equal(result.trace.usedFallback, false);
    assert.equal(result.trace.errors.length, 2);
    assert.equal(result.trace.totalTokens, 470);
    assert.match(result.trace.reasoning ?? '', /Fixed valid selection/);
  });

  it('aborts slow LLM calls when hard shot-clock expires and plays legal fallback', async () => {
    const engine = new GameEngine({ mode: 'SIT_N_GO', maxPlayers: 3, seed: 'timeout-test' });
    engine.addPlayer({ id: 'p1', name: 'SlowLLM' });
    engine.addPlayer({ id: 'p2', name: 'B' });
    engine.addPlayer({ id: 'p3', name: 'C' });
    engine.startGame({ preserveSeatOrder: true, dealerSeatIndex: 0 });

    const view = engine.getPlayerView('p1')!;

    const hangingProvider: LlmProvider = {
      async complete(req) {
        return new Promise((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('should have aborted earlier')), 10_000);
          req.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      },
    };

    const agent = new LlmBenchmarkAgent(
      { id: 'slow-llm', name: 'Slow LLM', type: 'openrouter', model: 'test/slow' },
      hangingProvider,
      2,
    );

    const started = Date.now();
    const result = await agent.decide({
      view,
      recentHands: [],
      timeoutLimitMs: 300,
      submitAttempt: async (action) => {
        const res = engine.submitAction('p1', action);
        if (res.ok) return { ok: true, view: res.value };
        return { ok: false, errorMessage: `${res.error.code}: ${res.error.message}` };
      },
    });
    const elapsed = Date.now() - started;

    assert.equal(result.trace.timedOut, true);
    assert.equal(result.trace.usedFallback, true);
    assert.ok(elapsed < 1500, `Expected fast abort near 300ms, took ${elapsed}ms`);
  });

  it('enforces hard shot-clock even if provider ignores AbortSignal completely', async () => {
    const engine = new GameEngine({ mode: 'SIT_N_GO', maxPlayers: 3, seed: 'unresponsive-timeout-test' });
    engine.addPlayer({ id: 'p1', name: 'HungLLM' });
    engine.addPlayer({ id: 'p2', name: 'B' });
    engine.addPlayer({ id: 'p3', name: 'C' });
    engine.startGame({ preserveSeatOrder: true, dealerSeatIndex: 0 });

    const view = engine.getPlayerView('p1')!;
    const ignoresSignalProvider: LlmProvider = {
      async complete() {
        return new Promise(() => {
          // Intentionally never resolves and ignores AbortSignal
        });
      },
    };

    const agent = new LlmBenchmarkAgent(
      { id: 'hung-llm', name: 'Hung LLM', type: 'openrouter', model: 'test/hung' },
      ignoresSignalProvider,
      2,
    );

    const started = Date.now();
    const result = await agent.decide({
      view,
      recentHands: [],
      timeoutLimitMs: 250,
      submitAttempt: async (action) => {
        const res = engine.submitAction('p1', action);
        if (res.ok) return { ok: true, view: res.value };
        return { ok: false, errorMessage: `${res.error.code}: ${res.error.message}` };
      },
    });
    const elapsed = Date.now() - started;

    assert.equal(result.trace.timedOut, true);
    assert.equal(result.trace.usedFallback, true);
    assert.ok(elapsed < 1000, `Expected hard race abort near 250ms, took ${elapsed}ms`);
  });
});

describe('BenchmarkRunner end-to-end 5-player Sit and Go with persistence & resume', () => {
  it('runs 5-player duplicate SNG, writes SQLite/JSONL/summary/reports, and resumes cleanly', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tap-bench-test-'));
    try {
      const config: BenchmarkConfig = {
        name: 'Test 5P SNG',
        mode: 'SIT_N_GO',
        variant: 'normal',
        maxPlayers: 5,
        startingChips: 225,
        maxHands: 80,
        seed: 'e2e-sng-test',
        duplicateDeals: false,
        baseSeedsCount: 2,
        concurrency: 2,
        runsDir: tmpDir,
        contestants: [
          { id: 'm1', name: 'Mock Claude', type: 'mock_llm', model: 'mock/claude' },
          { id: 'm2', name: 'Mock GPT', type: 'mock_llm', model: 'mock/gpt' },
          { id: 'h1', name: 'Heuristic', type: 'heuristic_bot' },
          { id: 'r1', name: 'Random 1', type: 'random_bot' },
          { id: 'r2', name: 'Random 2', type: 'random_bot' },
        ],
      };

      const runner = new BenchmarkRunner();
      const summary = await runner.run(config, { runId: 'unit-test-run', onProgress: () => {}, forceEmbedded: true });

      assert.equal(summary.status, 'completed');
      assert.equal(summary.gamesCompleted, 2);
      assert.equal(summary.totalGames, 2);
      assert.equal(summary.leaderboard.length, 5);
      assert.ok(summary.totalHandsPlayed >= 2);

      // Verify artifacts written to disk
      const runDir = path.join(tmpDir, 'unit-test-run');
      assert.equal(fs.existsSync(path.join(runDir, 'summary.json')), true);
      assert.equal(fs.existsSync(path.join(runDir, 'report.md')), true);
      assert.equal(fs.existsSync(path.join(runDir, 'leaderboard.csv')), true);
      assert.equal(fs.existsSync(path.join(runDir, 'traces.jsonl')), true);
      assert.equal(fs.existsSync(path.join(runDir, 'bench.db')), true);
      assert.equal(fs.existsSync(path.join(runDir, 'games', 'game-0000.json')), true);

      // Resume should complete instantaneously with 0 pending games
      const resumed = await runner.run(config, { runId: 'unit-test-run', onProgress: () => {}, forceEmbedded: true });
      assert.equal(resumed.gamesCompleted, 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
