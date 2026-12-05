import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { renderCsvReport, renderMarkdownReport } from '../metrics/analytics.js';
import type { RunSummary, SavedGameArtifact } from '../types.js';

export class RunStore {
  public readonly runDir: string;
  public readonly gamesDir: string;
  public readonly tracesPath: string;
  public readonly summaryPath: string;
  public readonly dbPath: string;
  private readonly db: DatabaseSync;

  constructor(runsRootDir: string, public readonly runId: string) {
    this.runDir = path.join(runsRootDir, runId);
    this.gamesDir = path.join(this.runDir, 'games');
    this.tracesPath = path.join(this.runDir, 'traces.jsonl');
    this.summaryPath = path.join(this.runDir, 'summary.json');
    this.dbPath = path.join(this.runDir, 'bench.db');

    fs.mkdirSync(this.gamesDir, { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS games (
        game_index INTEGER PRIMARY KEY,
        game_id TEXT NOT NULL,
        seed TEXT NOT NULL,
        seat_rotation INTEGER NOT NULL,
        mode TEXT NOT NULL,
        variant TEXT NOT NULL,
        hands_played INTEGER NOT NULL,
        winner_contestant_id TEXT,
        completed_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS game_results (
        game_index INTEGER NOT NULL,
        contestant_id TEXT NOT NULL,
        player_name TEXT NOT NULL,
        model TEXT NOT NULL,
        harness TEXT,
        seat_index INTEGER NOT NULL,
        placement INTEGER NOT NULL,
        ending_chips INTEGER NOT NULL,
        net_chips INTEGER NOT NULL,
        sng_points INTEGER NOT NULL,
        PRIMARY KEY (game_index, contestant_id)
      );

      CREATE TABLE IF NOT EXISTS decision_traces (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        game_index INTEGER NOT NULL,
        hand_number INTEGER NOT NULL,
        phase TEXT NOT NULL,
        contestant_id TEXT NOT NULL,
        model TEXT NOT NULL,
        harness TEXT,
        action_type TEXT NOT NULL,
        attempts INTEGER NOT NULL,
        used_fallback INTEGER NOT NULL,
        latency_ms INTEGER NOT NULL,
        total_tokens INTEGER NOT NULL,
        cost_usd REAL NOT NULL,
        timestamp TEXT NOT NULL
      );
    `);

    // Backwards-compatible migration for existing bench.db files created before harness support
    try {
      this.db.exec(`ALTER TABLE game_results ADD COLUMN harness TEXT`);
    } catch {
      // Column already exists
    }
    try {
      this.db.exec(`ALTER TABLE decision_traces ADD COLUMN harness TEXT`);
    } catch {
      // Column already exists
    }
  }

  getGamePath(gameIndex: number): string {
    return path.join(this.gamesDir, `game-${String(gameIndex).padStart(4, '0')}.json`);
  }

  hasCompletedGame(gameIndex: number): boolean {
    return fs.existsSync(this.getGamePath(gameIndex));
  }

  loadCompletedGames(): SavedGameArtifact[] {
    if (!fs.existsSync(this.gamesDir)) return [];
    const files = fs
      .readdirSync(this.gamesDir)
      .filter((f) => f.startsWith('game-') && f.endsWith('.json'))
      .sort();
    return files.map((file) => JSON.parse(fs.readFileSync(path.join(this.gamesDir, file), 'utf8')) as SavedGameArtifact);
  }

  saveGame(artifact: SavedGameArtifact): void {
    // 1. Atomic JSON game artifact
    const gamePath = this.getGamePath(artifact.gameIndex);
    const tmpPath = `${gamePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(artifact, null, 2), 'utf8');
    fs.renameSync(tmpPath, gamePath);

    // 2. Append traces to JSONL
    if (artifact.traces.length > 0) {
      const lines =
        artifact.traces
          .map((t) => JSON.stringify({ gameIndex: artifact.gameIndex, gameId: artifact.gameId, ...t }))
          .join('\n') + '\n';
      fs.appendFileSync(this.tracesPath, lines, 'utf8');
    }

    // 3. Persist to SQLite index
    const winner = artifact.players.find((p) => p.placement === 1) ?? artifact.players[0];
    const insertGame = this.db.prepare(`
      INSERT OR REPLACE INTO games (
        game_index, game_id, seed, seat_rotation, mode, variant, hands_played, winner_contestant_id, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertGame.run(
      artifact.gameIndex,
      artifact.gameId,
      artifact.seed,
      artifact.seatRotation,
      artifact.mode,
      artifact.variant,
      artifact.handsPlayed,
      winner?.contestantId ?? null,
      artifact.completedAt,
    );

    const insertResult = this.db.prepare(`
      INSERT OR REPLACE INTO game_results (
        game_index, contestant_id, player_name, model, harness, seat_index, placement, ending_chips, net_chips, sng_points
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of artifact.players) {
      insertResult.run(
        artifact.gameIndex,
        p.contestantId,
        p.name,
        p.model,
        p.harness ?? null,
        p.seatIndex,
        p.placement,
        p.endingChips,
        p.netChips,
        p.sngPoints,
      );
    }

    const insertTrace = this.db.prepare(`
      INSERT INTO decision_traces (
        game_index, hand_number, phase, contestant_id, model, harness, action_type, attempts, used_fallback, latency_ms, total_tokens, cost_usd, timestamp
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const t of artifact.traces) {
      insertTrace.run(
        artifact.gameIndex,
        t.handNumber,
        t.phase,
        t.contestantId,
        t.model,
        t.harness ?? null,
        t.action.type,
        t.attempts,
        t.usedFallback ? 1 : 0,
        t.latencyMs,
        t.totalTokens,
        t.costUsd,
        t.timestamp,
      );
    }
  }

  saveSummary(summary: RunSummary): void {
    const tmpPath = `${this.summaryPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(summary, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.summaryPath);

    // Also keep human-readable Markdown & CSV reports always fresh
    const md = renderMarkdownReport(summary.name, summary.config.mode, summary.config.variant, summary.leaderboard);
    fs.writeFileSync(path.join(this.runDir, 'report.md'), md, 'utf8');
    fs.writeFileSync(path.join(this.runDir, 'leaderboard.csv'), renderCsvReport(summary.leaderboard), 'utf8');
  }

  loadSummary(): RunSummary | null {
    if (!fs.existsSync(this.summaryPath)) return null;
    return JSON.parse(fs.readFileSync(this.summaryPath, 'utf8')) as RunSummary;
  }

  close(): void {
    this.db.close();
  }
}
