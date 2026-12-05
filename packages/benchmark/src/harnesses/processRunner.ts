import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChatMessage } from '../providers/openrouter.js';

export interface SubprocessOptions {
  command: string;
  args: string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  stdin?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  maxOutputBytes?: number;
}

export interface SubprocessResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  latencyMs: number;
}

const COMMON_BIN_DIRS = [
  path.join(os.homedir(), '.local', 'bin'),
  path.join(os.homedir(), '.opencode', 'bin'),
  path.join(os.homedir(), '.bun', 'bin'),
  path.join(os.homedir(), '.antigravity', 'antigravity', 'bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
];

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves a harness CLI binary from:
 * 1. Explicit config `binaryPath`
 * 2. Environment variable (e.g. `HARNESS_CLAUDE_CODE_BIN`)
 * 3. Current `$PATH` + common local macOS/Linux user bin directories
 */
export function resolveCliBinary(
  defaultBinary: string,
  envVarName?: string,
  explicitPath?: string,
): string | null {
  const candidates: string[] = [];
  if (explicitPath?.trim()) candidates.push(explicitPath.trim());
  if (envVarName && process.env[envVarName]?.trim()) {
    candidates.push(process.env[envVarName]!.trim());
  }

  for (const candidate of candidates) {
    if (path.isAbsolute(candidate) || candidate.includes(path.sep)) {
      const resolved = path.resolve(candidate);
      if (isExecutableFile(resolved)) return resolved;
      // Allow explicit path to fail loudly later if not found, rather than silently picking wrong binary
      return null;
    }
    const found = findInPath(candidate);
    if (found) return found;
    return null;
  }

  return findInPath(defaultBinary);
}

function findInPath(binaryName: string): string | null {
  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const seen = new Set<string>();
  for (const dir of [...pathDirs, ...COMMON_BIN_DIRS]) {
    if (seen.has(dir)) continue;
    seen.add(dir);
    const full = path.join(dir, binaryName);
    if (isExecutableFile(full)) return full;
  }
  return null;
}

/**
 * Kills an entire detached process group cleanly (SIGTERM -> SIGKILL grace).
 */
export function killProcessGroup(pid: number | undefined): void {
  if (!pid || pid <= 0) return;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    try {
      process.kill(pid, 'SIGTERM');
    } catch {
      return;
    }
  }

  const killTimer = setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // Already exited
      }
    }
  }, 1500);
  killTimer.unref();
}

/**
 * Runs a CLI subprocess inside its own detached process group with hard AbortSignal
 * and wall-clock timeout enforcement.
 */
export function runSubprocess(options: SubprocessOptions): Promise<SubprocessResult> {
  const started = performance.now();
  const maxBytes = options.maxOutputBytes ?? 10 * 1024 * 1024;

  return new Promise<SubprocessResult>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new Error(`TIMEOUT: Aborted before spawning ${options.command}`));
      return;
    }

    const child = spawn(options.command, options.args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      detached: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timedOut = false;

    const cleanup = () => {
      if (timeoutTimer) clearTimeout(timeoutTimer);
      options.signal?.removeEventListener('abort', onAbort);
    };

    const failWithTimeout = (reason: string) => {
      if (settled) return;
      settled = true;
      timedOut = true;
      cleanup();
      killProcessGroup(child.pid);
      reject(new Error(`TIMEOUT: ${reason}`));
    };

    const onAbort = () => {
      failWithTimeout(`Shot clock expired while running ${path.basename(options.command)}`);
    };
    options.signal?.addEventListener('abort', onAbort, { once: true });

    const timeoutTimer =
      options.timeoutMs !== undefined && options.timeoutMs > 0
        ? setTimeout(() => {
            failWithTimeout(
              `Exceeded ${Math.round(options.timeoutMs!)}ms deadline for ${path.basename(options.command)}`,
            );
          }, Math.max(200, options.timeoutMs))
        : null;

    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdoutBytes < maxBytes) {
        stdoutChunks.push(chunk);
        stdoutBytes += chunk.length;
      }
    });

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBytes < maxBytes) {
        stderrChunks.push(chunk);
        stderrBytes += chunk.length;
      }
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Failed to spawn ${options.command}: ${err.message}`));
    });

    child.on('close', (exitCode, signal) => {
      if (settled || timedOut) return;
      settled = true;
      cleanup();
      resolve({
        exitCode,
        signal,
        stdout: Buffer.concat(stdoutChunks).toString('utf8'),
        stderr: Buffer.concat(stderrChunks).toString('utf8'),
        latencyMs: Math.round(performance.now() - started),
      });
    });

    if (options.stdin !== undefined) {
      child.stdin?.on('error', () => {
        // Ignore EPIPE if process exits quickly before reading stdin
      });
      child.stdin?.end(options.stdin, 'utf8');
    } else {
      child.stdin?.end();
    }
  });
}

/**
 * Splits messages into system prompt + user turn text (including any retry history).
 * When `resumingSession` is true, returns only the newest user message so prior turns
 * already stored inside the harness session are not duplicated.
 */
export function formatMessagesForHarness(
  messages: ChatMessage[],
  resumingSession: boolean,
): { systemPrompt: string; userPrompt: string; combinedPrompt: string } {
  const systemParts = messages.filter((m) => m.role === 'system').map((m) => m.content.trim());
  const systemPrompt = systemParts.join('\n\n');
  const conversation = messages.filter((m) => m.role !== 'system');

  let userPrompt: string;
  if (resumingSession) {
    const lastUser = [...conversation].reverse().find((m) => m.role === 'user');
    userPrompt = lastUser?.content.trim() ?? '';
  } else if (conversation.length <= 1) {
    userPrompt = conversation[0]?.content.trim() ?? '';
  } else {
    // Include retry feedback transcript cleanly
    userPrompt = conversation
      .map((m, idx) => {
        if (idx === 0 && m.role === 'user') return m.content.trim();
        const label = m.role === 'assistant' ? 'PREVIOUS_INVALID_RESPONSE' : 'VALIDATION_FEEDBACK';
        return `[${label}]\n${m.content.trim()}`;
      })
      .join('\n\n---\n\n');
  }

  const combinedPrompt =
    !resumingSession && systemPrompt
      ? `${systemPrompt}\n\n---\n\n${userPrompt}`
      : userPrompt;

  return { systemPrompt, userPrompt, combinedPrompt };
}

/**
 * Parses NDJSON lines safely, ignoring non-JSON log banners.
 */
export function parseNdjsonLines(stdout: string): Array<Record<string, unknown>> {
  const events: Array<Record<string, unknown>> = [];
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || (!line.startsWith('{') && !line.startsWith('['))) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        events.push(parsed as Record<string, unknown>);
      }
    } catch {
      // Ignore partial or non-JSON log lines
    }
  }
  return events;
}

/**
 * Manages isolated temporary workspaces per game seat so harnesses cannot inspect
 * repository files, saved runs, seeds, or sibling players.
 */
export class SeatWorkspaceManager {
  private readonly dirs: string[] = [];

  createSeatWorkspace(gameId: string, seatIndex: number): string {
    const safeGame = gameId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'game';
    const rand = crypto.randomBytes(4).toString('hex');
    const dir = path.join(os.tmpdir(), 'tap-bench-seats', `${safeGame}-s${seatIndex}-${rand}`);
    fs.mkdirSync(dir, { recursive: true });
    this.dirs.push(dir);
    return dir;
  }

  cleanupAll(): void {
    for (const dir of this.dirs.splice(0, this.dirs.length)) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

export async function probeBinaryVersion(binaryPath: string, args: string[] = ['--version']): Promise<string | null> {
  try {
    const res = await runSubprocess({
      command: binaryPath,
      args,
      cwd: os.tmpdir(),
      timeoutMs: 5_000,
    });
    const combined = `${res.stdout}\n${res.stderr}`.trim();
    const firstLine = combined.split(/\r?\n/).find((l) => l.trim().length > 0);
    return firstLine?.trim().slice(0, 120) ?? null;
  } catch {
    return null;
  }
}
