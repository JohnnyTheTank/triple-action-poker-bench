import {
  formatMessagesForHarness,
  parseNdjsonLines,
  probeBinaryVersion,
  resolveCliBinary,
  runSubprocess,
} from './processRunner.js';
import type { AgentHarness, HarnessHealthStatus, HarnessTurnRequest, HarnessTurnResult } from './types.js';

function normalizeCodexModel(model: string, harnessModel?: string): string {
  if (harnessModel?.trim()) return harnessModel.trim();
  return model.replace(/^openai\//i, '').trim();
}

function parseCodexOutput(stdout: string): {
  content: string;
  reasoning: string | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  sessionId?: string;
  errorMessage?: string;
} {
  const events = parseNdjsonLines(stdout);
  if (events.length === 0) {
    return {
      content: stdout.trim(),
      reasoning: null,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costUsd: 0,
    };
  }

  const textParts: string[] = [];
  const reasoningParts: string[] = [];
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  let costUsd = 0;
  let sessionId: string | undefined;
  let errorMessage: string | undefined;

  for (const ev of events) {
    if (typeof ev.thread_id === 'string') sessionId = ev.thread_id;
    else if (typeof ev.session_id === 'string') sessionId = ev.session_id;

    const evType = String(ev.type ?? '');
    if (evType === 'item.completed' && ev.item && typeof ev.item === 'object') {
      const item = ev.item as Record<string, unknown>;
      const itemType = String(item.type ?? '');
      const text = typeof item.text === 'string' ? item.text : '';
      if ((itemType === 'agent_message' || itemType === 'message') && text) {
        textParts.push(text);
      } else if (itemType === 'reasoning' && text) {
        reasoningParts.push(text);
      }
    } else if (evType === 'turn.completed') {
      const usage = (ev.usage ?? {}) as Record<string, unknown>;
      const input = Number(usage.input_tokens ?? 0) || 0;
      const cached = Number(usage.cached_input_tokens ?? 0) || 0;
      const output = Number(usage.output_tokens ?? 0) || 0;
      promptTokens += input + cached;
      completionTokens += output;
      totalTokens += input + cached + output;
      costUsd += Number(ev.cost_usd ?? 0) || 0;
    } else if (evType === 'error' || evType === 'turn.failed') {
      errorMessage = String(
        (ev.error as Record<string, unknown> | undefined)?.message ?? ev.message ?? 'Codex CLI returned an error',
      );
    }
  }

  return {
    content: textParts.join('\n').trim(),
    reasoning: reasoningParts.length ? reasoningParts.join('\n\n').trim() : null,
    promptTokens,
    completionTokens,
    totalTokens: totalTokens || promptTokens + completionTokens,
    costUsd,
    sessionId,
    errorMessage,
  };
}

export class CodexHarness implements AgentHarness {
  public readonly id = 'codex' as const;
  public readonly displayName = 'Codex';
  public readonly binaryEnvVar = 'HARNESS_CODEX_BIN';
  public readonly defaultBinary = 'codex';

  async checkHealth(options?: { binaryPath?: string }): Promise<HarnessHealthStatus> {
    const binaryPath = resolveCliBinary(this.defaultBinary, this.binaryEnvVar, options?.binaryPath);
    if (!binaryPath) {
      return {
        harnessId: this.id,
        displayName: this.displayName,
        available: false,
        binaryPath: null,
        version: null,
        authStatus: process.env.OPENAI_API_KEY ? 'ok' : 'unknown',
        details: 'Codex CLI (`codex`) not found in PATH (optional / future harness).',
        installHint: 'Install via `npm i -g @openai/codex` or set HARNESS_CODEX_BIN=/path/to/codex',
      };
    }

    const version = await probeBinaryVersion(binaryPath, ['--version']);
    return {
      harnessId: this.id,
      displayName: this.displayName,
      available: true,
      binaryPath,
      version,
      authStatus: process.env.OPENAI_API_KEY ? 'ok' : 'unknown',
      details: version ? `Ready (${version})` : 'Binary found',
    };
  }

  async completeTurn(request: HarnessTurnRequest): Promise<HarnessTurnResult> {
    const binaryPath = resolveCliBinary(this.defaultBinary, this.binaryEnvVar, request.binaryPath);
    if (!binaryPath) {
      throw new Error(
        `Codex CLI ("${request.binaryPath ?? this.defaultBinary}") not found. Install Codex CLI or set ${this.binaryEnvVar}.`,
      );
    }

    const resuming = request.sessionMode === 'per_game' && Boolean(request.sessionId);
    const { combinedPrompt } = formatMessagesForHarness(request.messages, resuming);
    const modelName = normalizeCodexModel(request.model, request.harnessModel);

    const args: string[] = ['exec'];
    if (resuming && request.sessionId) {
      args.push('resume', request.sessionId);
    }

    args.push('--model', modelName, '--json', '--skip-git-repo-check');
    args.push('--sandbox', request.toolPolicy === 'sandboxed' ? 'workspace-write' : 'read-only');

    if (request.reasoningEffort) {
      args.push('-c', `model_reasoning_effort=${request.reasoningEffort}`);
    }

    if (request.extraArgs?.length) {
      args.push(...request.extraArgs);
    }

    // "-" instructs Codex exec to read the prompt from stdin
    args.push('-');

    const res = await runSubprocess({
      command: binaryPath,
      args,
      cwd: request.cwd,
      stdin: combinedPrompt,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
    });

    const parsed = parseCodexOutput(res.stdout);
    if (res.exitCode !== 0 || parsed.errorMessage) {
      const detail = parsed.errorMessage || res.stderr.trim() || res.stdout.trim() || `exit code ${res.exitCode}`;
      throw new Error(`Codex harness error (${modelName}): ${detail.slice(0, 500)}`);
    }

    return {
      content: parsed.content,
      reasoning: parsed.reasoning,
      promptTokens: parsed.promptTokens,
      completionTokens: parsed.completionTokens,
      totalTokens: parsed.totalTokens,
      costUsd: parsed.costUsd,
      latencyMs: res.latencyMs,
      sessionId: parsed.sessionId ?? request.sessionId,
      rawStdout: res.stdout,
    };
  }
}
