import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkHarnessesHealth, createDefaultHarnessRegistry, formatHealthReport } from './harnesses/index.js';
import { renderMarkdownReport } from './metrics/analytics.js';
import { BenchmarkRunner } from './runner/matchRunner.js';
import { RunStore } from './storage/runStore.js';
import type { BenchmarkConfig } from './types.js';

function findRepoRoot(startDir: string): string {
  let cur = startDir;
  for (let i = 0; i < 6; i++) {
    if (fs.existsSync(path.join(cur, 'pnpm-workspace.yaml'))) return cur;
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return startDir;
}

const repoRoot = findRepoRoot(path.dirname(fileURLToPath(import.meta.url)));

// Load root .env first, then local .env if present
dotenv.config({ path: path.join(repoRoot, '.env') });
dotenv.config();

function parseArgs(argv: string[]) {
  const args = argv.slice(2).filter((a) => a !== '--');
  const command = args[0] ?? 'help';
  const flags: Record<string, string> = {};
  for (let i = 1; i < args.length; i++) {
    const arg = args[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i += 1;
      } else {
        flags[key] = 'true';
      }
    }
  }
  return { command, flags };
}

function applyTimeoutFlags(config: BenchmarkConfig, flags: Record<string, string>) {
  if (flags['timeout-ms']) {
    const ms = Number(flags['timeout-ms']);
    if (Number.isFinite(ms) && ms >= 1000) {
      config.timeoutsMs = { SELECTING: ms, MATCHING: ms, BETTING: ms };
    }
  }
  const overrides: Partial<NonNullable<BenchmarkConfig['timeoutsMs']>> = { ...(config.timeoutsMs ?? {}) };
  if (flags['selecting-timeout-ms']) overrides.SELECTING = Number(flags['selecting-timeout-ms']);
  if (flags['matching-timeout-ms']) overrides.MATCHING = Number(flags['matching-timeout-ms']);
  if (flags['betting-timeout-ms']) overrides.BETTING = Number(flags['betting-timeout-ms']);
  if (Object.keys(overrides).length > 0) {
    config.timeoutsMs = overrides;
  }
}

async function main() {
  const { command, flags } = parseArgs(process.argv);
  const rawRunsDir = flags['runs-dir'] ?? process.env.RUNS_DIR ?? './runs';
  const defaultRunsDir = path.isAbsolute(rawRunsDir) ? rawRunsDir : path.resolve(repoRoot, rawRunsDir);

  if (command === 'doctor') {
    const registry = createDefaultHarnessRegistry();
    let config: BenchmarkConfig | undefined;
    if (flags.config) {
      const resolvedConfig = path.resolve(process.cwd(), flags.config);
      config = JSON.parse(fs.readFileSync(resolvedConfig, 'utf8')) as BenchmarkConfig;
    }
    const result = await checkHarnessesHealth(registry, config);
    console.log(formatHealthReport(result.statuses));
    if (config && !result.ok) {
      process.exit(1);
    }
    return;
  }

  if (command === 'run') {
    const configPath = flags.config;
    if (!configPath) {
      console.error('Usage: bench run --config <path-to-config.json> [--run-id <id>] [--api-url <url>] [--timeout-ms <ms>] [--tool-policy none|sandboxed] [--session-mode stateless|per_game] [--runs-dir <dir>]');
      process.exit(1);
    }
    const resolvedConfig = path.resolve(process.cwd(), configPath);
    const config = JSON.parse(fs.readFileSync(resolvedConfig, 'utf8')) as BenchmarkConfig;
    config.runsDir = defaultRunsDir;
    if (flags['api-url']) config.apiBaseUrl = flags['api-url'];
    if (flags['tool-policy'] === 'none' || flags['tool-policy'] === 'sandboxed') {
      config.toolPolicy = flags['tool-policy'];
    }
    if (flags['session-mode'] === 'stateless' || flags['session-mode'] === 'per_game') {
      config.sessionMode = flags['session-mode'];
    }
    if (flags.hands) {
      const h = Number(flags.hands);
      if (Number.isInteger(h)) {
        config.handsPerGame = h;
        config.maxHands = h;
      }
    }
    applyTimeoutFlags(config, flags);

    const runner = new BenchmarkRunner();
    const summary = await runner.run(config, {
      runId: flags['run-id'],
      skipPreflight: flags['skip-preflight'] === 'true',
    });
    console.log('\n' + renderMarkdownReport(summary.name, summary.config.mode, summary.config.variant, summary.leaderboard));
    return;
  }

  if (command === 'resume') {
    const runId = flags['run-id'];
    if (!runId) {
      console.error('Usage: bench resume --run-id <runId> [--timeout-ms <ms>] [--runs-dir <dir>]');
      process.exit(1);
    }
    const store = new RunStore(defaultRunsDir, runId);
    const existing = store.loadSummary();
    store.close();
    if (!existing) {
      console.error(`Run "${runId}" not found in ${defaultRunsDir}`);
      process.exit(1);
    }
    const config = { ...existing.config, runsDir: defaultRunsDir };
    if (flags['api-url']) config.apiBaseUrl = flags['api-url'];
    applyTimeoutFlags(config, flags);
    const runner = new BenchmarkRunner();
    const summary = await runner.run(config, { runId });
    console.log('\n' + renderMarkdownReport(summary.name, summary.config.mode, summary.config.variant, summary.leaderboard));
    return;
  }

  if (command === 'report') {
    const runId = flags['run-id'];
    if (!runId) {
      console.error('Usage: bench report --run-id <runId> [--runs-dir <dir>]');
      process.exit(1);
    }
    const store = new RunStore(defaultRunsDir, runId);
    const summary = store.loadSummary();
    store.close();
    if (!summary) {
      console.error(`Run "${runId}" not found in ${defaultRunsDir}`);
      process.exit(1);
    }
    console.log(renderMarkdownReport(summary.name, summary.config.mode, summary.config.variant, summary.leaderboard));
    return;
  }

  console.log(`Triple Action Poker LLM Benchmark CLI

Commands:
  doctor  [--config <file.json>]
  run     --config <file.json> [--run-id <id>] [--api-url <url>] [--hands <n>] [--timeout-ms <ms>] [--tool-policy none|sandboxed] [--session-mode stateless|per_game] [--runs-dir <dir>]
  resume  --run-id <id> [--timeout-ms <ms>] [--runs-dir <dir>]
  report  --run-id <id> [--runs-dir <dir>]
`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
