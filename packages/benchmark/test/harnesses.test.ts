import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  AntigravityHarness,
  ClaudeCodeHarness,
  CodexHarness,
  HarnessRegistry,
  OpenCodeHarness,
  SeatWorkspaceManager,
  autoRouteHarnessForModel,
  createDefaultHarnessRegistry,
  resolveContestantHarnessId,
} from '../src/harnesses/index.js';
import { BenchmarkRunner } from '../src/runner/matchRunner.js';
import type { BenchmarkConfig } from '../src/types.js';

function createExecutableMockScript(dir: string, name: string, jsBody: string): string {
  const filePath = path.join(dir, name);
  const content = `#!/usr/bin/env node\n${jsBody}\n`;
  fs.writeFileSync(filePath, content, { mode: 0o755 });
  return filePath;
}

describe('Agent Harnesses & Registry', () => {
  it('auto-routes Anthropic->claude-code, Google->antigravity, and everything else->opencode', () => {
    assert.equal(autoRouteHarnessForModel('anthropic/claude-opus-5.5'), 'claude-code');
    assert.equal(autoRouteHarnessForModel('claude-fable-5.2'), 'claude-code');
    assert.equal(autoRouteHarnessForModel('google/gemini-4-neon'), 'antigravity');
    assert.equal(autoRouteHarnessForModel('openai/gpt-6.2-astra'), 'opencode');
    assert.equal(autoRouteHarnessForModel('deepseek/deepseek-v4-pro-0813'), 'opencode');
    assert.equal(autoRouteHarnessForModel('qwen/qwen3.8-2.4t-a95b'), 'opencode');

    assert.equal(
      resolveContestantHarnessId({
        id: 'codex-player',
        name: 'GPT Codex',
        type: 'harness',
        harness: 'codex',
        model: 'openai/gpt-6.2-astra',
      }),
      'codex',
    );

    assert.equal(
      resolveContestantHarnessId({
        id: 'legacy-or',
        name: 'Legacy OR',
        type: 'openrouter',
        model: 'anthropic/claude-opus-5.5',
      }),
      'openrouter',
    );

    assert.equal(
      resolveContestantHarnessId({
        id: 'bot',
        name: 'Anchor',
        type: 'heuristic_bot',
      }),
      undefined,
    );
  });

  it('supports registering custom future harnesses in HarnessRegistry', () => {
    const registry = createDefaultHarnessRegistry();
    assert.equal(registry.has('claude-code'), true);
    assert.equal(registry.has('antigravity'), true);
    assert.equal(registry.has('opencode'), true);
    assert.equal(registry.has('codex'), true);
    assert.equal(registry.has('openrouter'), true);

    registry.register({
      id: 'cursor-agent',
      displayName: 'Cursor Agent',
      checkHealth: async () => ({
        harnessId: 'cursor-agent',
        displayName: 'Cursor Agent',
        available: true,
        binaryPath: '/usr/local/bin/cursor-agent',
        version: '1.0.0',
        authStatus: 'ok',
        details: 'Ready',
      }),
      completeTurn: async () => ({
        content: '{"type":"BET","doubles":[],"fold":null}',
        reasoning: null,
        promptTokens: 10,
        completionTokens: 5,
        totalTokens: 15,
        costUsd: 0,
        latencyMs: 5,
      }),
    });

    assert.equal(registry.has('cursor-agent'), true);
    assert.equal(registry.getOrThrow('cursor-agent').displayName, 'Cursor Agent');
  });

  it('invokes ClaudeCodeHarness with isolated flags, parses JSON envelope, tokens, cost & session_id', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tap-harness-cc-'));
    try {
      const mockBin = createExecutableMockScript(
        tmpDir,
        'mock-claude',
        `
        const fs = require('fs');
        const stdin = fs.readFileSync(0, 'utf8');
        const args = process.argv.slice(2);
        const out = {
          type: 'result',
          is_error: false,
          session_id: 'sess-cc-123',
          result: JSON.stringify({ type: 'BET', doubles: [0], fold: null, reasoning: 'Strong top pair' }),
          usage: { input_tokens: 120, cache_read_input_tokens: 30, output_tokens: 45 },
          total_cost_usd: 0.0123,
          receivedArgs: args,
          receivedStdinLen: stdin.length,
        };
        process.stdout.write(JSON.stringify(out));
        `,
      );

      const harness = new ClaudeCodeHarness();
      const seatDir = path.join(tmpDir, 'seat-0');
      fs.mkdirSync(seatDir);

      const res = await harness.completeTurn({
        model: 'anthropic/claude-opus-5.5',
        messages: [
          { role: 'system', content: 'Play Triple Action Poker.' },
          { role: 'user', content: 'Choose BET action.' },
        ],
        reasoningEffort: 'high',
        toolPolicy: 'none',
        sessionMode: 'stateless',
        cwd: seatDir,
        binaryPath: mockBin,
        timeoutMs: 10_000,
      });

      const parsedAction = JSON.parse(res.content);
      assert.equal(parsedAction.type, 'BET');
      assert.deepEqual(parsedAction.doubles, [0]);
      assert.equal(parsedAction.fold, null);
      assert.equal(res.promptTokens, 150);
      assert.equal(res.completionTokens, 45);
      assert.equal(res.totalTokens, 195);
      assert.ok(Math.abs(res.costUsd - 0.0123) < 1e-6);
      assert.equal(res.sessionId, 'sess-cc-123');

      const raw = JSON.parse(res.rawStdout!);
      assert.ok(raw.receivedArgs.includes('--model'));
      assert.ok(raw.receivedArgs.includes('claude-opus-5.5'));
      assert.ok(raw.receivedArgs.includes('--effort'));
      assert.ok(raw.receivedArgs.includes('high'));
      assert.ok(raw.receivedArgs.includes('--tools'));
      assert.ok(raw.receivedArgs.includes('--no-session-persistence'));
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('invokes AntigravityHarness, OpenCodeHarness, and CodexHarness and parses JSON/NDJSON outputs', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tap-harness-multi-'));
    try {
      const mockAgy = createExecutableMockScript(
        tmpDir,
        'mock-agy',
        `
        const fs = require('fs');
        fs.readFileSync(0, 'utf8');
        process.stdout.write(JSON.stringify({
          structured_output: { type: 'BET', doubles: [2], fold: null, reasoning: 'Nut flush draw' },
          thinking: 'Evaluating board 2 equity...',
          usage: { input_tokens: 80, output_tokens: 20, total_tokens: 100 },
          session_id: 'agy-sess-1',
        }));
        `,
      );

      const mockOpenCode = createExecutableMockScript(
        tmpDir,
        'mock-opencode',
        `
        const fs = require('fs');
        const path = require('path');
        fs.readFileSync(0, 'utf8');
        const cfgExists = fs.existsSync(path.join(process.cwd(), 'opencode.json'));
        if (!cfgExists) process.exit(2);
        const events = [
          { type: 'reasoning', sessionID: 'oc-sess-7', part: { text: 'Board 1 is mystery x4' } },
          { type: 'text', sessionID: 'oc-sess-7', part: { text: '{"type":"BET","doubles":[],"fold":0}' } },
          { type: 'step_finish', sessionID: 'oc-sess-7', part: { tokens: { input: 200, output: 50, reasoning: 40 }, cost: 0.004 } },
        ];
        process.stdout.write(events.map((e) => JSON.stringify(e)).join('\\n') + '\\n');
        `,
      );

      const mockCodex = createExecutableMockScript(
        tmpDir,
        'mock-codex',
        `
        const fs = require('fs');
        fs.readFileSync(0, 'utf8');
        const events = [
          { type: 'thread.started', thread_id: 'cdx-thread-9' },
          { type: 'item.completed', item: { type: 'reasoning', text: 'Checking fold liability' } },
          { type: 'item.completed', item: { type: 'agent_message', text: '{"type":"BET","doubles":[1],"fold":null}' } },
          { type: 'turn.completed', usage: { input_tokens: 90, output_tokens: 30 } },
        ];
        process.stdout.write(events.map((e) => JSON.stringify(e)).join('\\n') + '\\n');
        `,
      );

      const agySeat = path.join(tmpDir, 'seat-agy');
      const ocSeat = path.join(tmpDir, 'seat-oc');
      const cdxSeat = path.join(tmpDir, 'seat-cdx');
      fs.mkdirSync(agySeat);
      fs.mkdirSync(ocSeat);
      fs.mkdirSync(cdxSeat);

      const agyRes = await new AntigravityHarness().completeTurn({
        model: 'google/gemini-4-neon',
        messages: [{ role: 'user', content: 'Act' }],
        reasoningEffort: 'high',
        toolPolicy: 'none',
        sessionMode: 'stateless',
        cwd: agySeat,
        binaryPath: mockAgy,
      });
      assert.deepEqual(JSON.parse(agyRes.content).doubles, [2]);
      assert.ok(agyRes.reasoning?.includes('Evaluating board 2'));
      assert.equal(agyRes.totalTokens, 100);

      const ocRes = await new OpenCodeHarness().completeTurn({
        model: 'deepseek/deepseek-v4-pro-0813',
        messages: [{ role: 'user', content: 'Act' }],
        reasoningEffort: 'high',
        toolPolicy: 'none',
        sessionMode: 'stateless',
        cwd: ocSeat,
        binaryPath: mockOpenCode,
      });
      assert.equal(JSON.parse(ocRes.content).fold, 0);
      assert.ok(ocRes.reasoning?.includes('Board 1 is mystery'));
      assert.equal(ocRes.totalTokens, 290);
      assert.ok(Math.abs(ocRes.costUsd - 0.004) < 1e-6);
      assert.equal(ocRes.sessionId, 'oc-sess-7');

      const cdxRes = await new CodexHarness().completeTurn({
        model: 'openai/gpt-6.2-astra',
        messages: [{ role: 'user', content: 'Act' }],
        reasoningEffort: 'high',
        toolPolicy: 'none',
        sessionMode: 'stateless',
        cwd: cdxSeat,
        binaryPath: mockCodex,
      });
      assert.deepEqual(JSON.parse(cdxRes.content).doubles, [1]);
      assert.ok(cdxRes.reasoning?.includes('Checking fold liability'));
      assert.equal(cdxRes.totalTokens, 120);
      assert.equal(cdxRes.sessionId, 'cdx-thread-9');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('kills hung harness subprocesses cleanly on shot-clock timeout', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tap-harness-timeout-'));
    try {
      const slowBin = createExecutableMockScript(
        tmpDir,
        'mock-slow',
        `setTimeout(() => process.stdout.write('late'), 30000);`,
      );
      const started = Date.now();
      await assert.rejects(
        () =>
          new ClaudeCodeHarness().completeTurn({
            model: 'anthropic/claude-opus-5.5',
            messages: [{ role: 'user', content: 'Think forever' }],
            toolPolicy: 'none',
            sessionMode: 'stateless',
            cwd: tmpDir,
            binaryPath: slowBin,
            timeoutMs: 350,
          }),
        /TIMEOUT:/,
      );
      assert.ok(Date.now() - started < 2500);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('runs a full 10-hand Cash benchmark end-to-end with harness contestants and cleans up isolated workspaces', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tap-harness-e2e-'));
    try {
      const seenCwds = new Set<string>();
      const registry = new HarnessRegistry().register({
        id: 'claude-code',
        displayName: 'Claude Code',
        checkHealth: async () => ({
          harnessId: 'claude-code',
          displayName: 'Claude Code',
          available: true,
          binaryPath: '/mock/claude',
          version: 'mock',
          authStatus: 'ok',
          details: 'ok',
        }),
        completeTurn: async (req) => {
          seenCwds.add(req.cwd);
          return {
            content: 'not-json',
            reasoning: 'Mock harness reasoning',
            promptTokens: 50,
            completionTokens: 10,
            totalTokens: 60,
            costUsd: 0.001,
            latencyMs: 2,
          };
        },
      });

      const config: BenchmarkConfig = {
        name: 'Harness E2E Cash Test',
        mode: 'CASH',
        variant: 'normal',
        maxPlayers: 2,
        startingChips: 500,
        handsPerGame: 10,
        seed: 'harness-e2e-seed',
        duplicateDeals: false,
        baseSeedsCount: 1,
        concurrency: 1,
        maxRetries: 0,
        runsDir: tmpDir,
        contestants: [
          {
            id: 'cc-opus',
            name: 'Opus Harness',
            type: 'harness',
            harness: 'claude-code',
            model: 'anthropic/claude-opus-5.5',
            reasoningEffort: 'high',
          },
          {
            id: 'anchor',
            name: 'Anchor Bot',
            type: 'heuristic_bot',
          },
        ],
      };

      const runner = new BenchmarkRunner();
      const summary = await runner.run(config, {
        harnessRegistry: registry,
        forceEmbedded: true,
        onProgress: () => {},
      });

      assert.equal(summary.gamesCompleted, 1);
      assert.equal(summary.totalHandsPlayed, 10);
      const ccEntry = summary.leaderboard.find((m) => m.contestantId === 'cc-opus');
      assert.equal(ccEntry?.harness, 'claude-code');
      assert.equal(seenCwds.size, 1);
      for (const dir of seenCwds) {
        assert.equal(fs.existsSync(dir), false);
      }

      const wm = new SeatWorkspaceManager();
      const ws = wm.createSeatWorkspace('cleanup-test', 0);
      assert.equal(fs.existsSync(ws), true);
      wm.cleanupAll();
      assert.equal(fs.existsSync(ws), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
