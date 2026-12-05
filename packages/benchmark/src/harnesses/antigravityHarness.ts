import {
  formatMessagesForHarness,
  parseNdjsonLines,
  probeBinaryVersion,
  resolveCliBinary,
  runSubprocess,
} from './processRunner.js';
import type { AgentHarness, HarnessHealthStatus, HarnessTurnRequest, HarnessTurnResult } from './types.js';

function normalizeAntigravityModel(model: string, harnessModel?: string, reasoningEffort?: string): string {
  if (harnessModel?.trim()) return harnessModel.trim();
  const base = model.replace(/^google\//i, '').trim();
  if (reasoningEffort && !/-(low|medium|high|xhigh|max)$/i.test(base)) {
    return `${base}-${reasoningEffort}`;
  }
  return base;
}

function parseAntigravityOutput(stdout: string): {
  content: string;
  reasoning: string | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  sessionId?: string;
  isError: boolean;
  errorMessage?: string;
} {
  const trimmed = stdout.trim();
  let envelope: Record<string, unknown> | null = null;
  const reasoningParts: string[] = [];

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      envelope = parsed as Record<string, unknown>;
    }
  } catch {
    const events = parseNdjsonLines(trimmed);
    for (const ev of events) {
      if (typeof ev.thinking === 'string') reasoningParts.push(ev.thinking);
      if (typeof ev.reasoning === 'string') reasoningParts.push(ev.reasoning);
      if (ev.type === 'result' || 'result' in ev || 'structured_output' in ev || 'response' in ev) {
        envelope = ev;
      }
    }
  }

  if (!envelope) {
    return {
      content: trimmed,
      reasoning: reasoningParts.length ? reasoningParts.join('\n') : null,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      isError: false,
    };
  }

  const isError = envelope.is_error === true || envelope.status === 'error' || Boolean(envelope.error);
  let content = '';
  if (envelope.structured_output && typeof envelope.structured_output === 'object') {
    content = JSON.stringify(envelope.structured_output);
  } else if (typeof envelope.result === 'string') {
    content = envelope.result;
  } else if (typeof envelope.response === 'string') {
    content = envelope.response;
  } else if (typeof envelope.text === 'string') {
    content = envelope.text;
  } else if (envelope.result && typeof envelope.result === 'object') {
    content = JSON.stringify(envelope.result);
  }

  const usage = (envelope.usage ?? envelope.token_usage ?? {}) as Record<string, unknown>;
  const promptTokens = Number(usage.input_tokens ?? usage.prompt_tokens ?? usage.promptTokens ?? 0) || 0;
  const completionTokens = Number(usage.output_tokens ?? usage.completion_tokens ?? usage.completionTokens ?? 0) || 0;
  const totalTokens = Number(usage.total_tokens ?? usage.totalTokens ?? promptTokens + completionTokens) || 0;
  const costUsd = Number(envelope.total_cost_usd ?? envelope.cost_usd ?? envelope.cost ?? 0) || 0;
  const sessionId =
    typeof envelope.session_id === 'string'
      ? envelope.session_id
      : typeof envelope.conversation_id === 'string'
        ? envelope.conversation_id
        : undefined;

  if (typeof envelope.thinking === 'string') reasoningParts.push(envelope.thinking);
  if (typeof envelope.reasoning === 'string') reasoningParts.push(envelope.reasoning);

  const errorMessage = isError
    ? typeof envelope.error === 'string'
      ? envelope.error
      : typeof envelope.result === 'string'
        ? envelope.result
        : JSON.stringify(envelope.error ?? 'Antigravity CLI returned an error')
    : undefined;

  return {
    content,
    reasoning: reasoningParts.length ? reasoningParts.join('\n\n') : null,
    promptTokens,
    completionTokens,
    totalTokens,
    costUsd,
    sessionId,
    isError,
    errorMessage,
  };
}

export class AntigravityHarness implements AgentHarness {
  public readonly id = 'antigravity' as const;
  public readonly displayName = 'Antigravity';
  public readonly binaryEnvVar = 'HARNESS_ANTIGRAVITY_BIN';
  public readonly defaultBinary = 'agy';

  async checkHealth(options?: { binaryPath?: string }): Promise<HarnessHealthStatus> {
    const binaryPath = resolveCliBinary(this.defaultBinary, this.binaryEnvVar, options?.binaryPath);
    if (!binaryPath) {
      return {
        harnessId: this.id,
        displayName: this.displayName,
        available: false,
        binaryPath: null,
        version: null,
        authStatus: 'unknown',
        details: 'Antigravity CLI (`agy`) not found in PATH.',
        installHint: 'Install Antigravity CLI (`agy`) or set HARNESS_ANTIGRAVITY_BIN=/path/to/agy',
      };
    }

    const version = await probeBinaryVersion(binaryPath, ['--version']);
    return {
      harnessId: this.id,
      displayName: this.displayName,
      available: true,
      binaryPath,
      version,
      authStatus: 'unknown',
      details: version ? `Ready (${version})` : 'Binary found',
    };
  }

  async completeTurn(request: HarnessTurnRequest): Promise<HarnessTurnResult> {
    const binaryPath = resolveCliBinary(this.defaultBinary, this.binaryEnvVar, request.binaryPath);
    if (!binaryPath) {
      throw new Error(
        `Antigravity CLI ("${request.binaryPath ?? this.defaultBinary}") not found. Install Antigravity CLI or set ${this.binaryEnvVar}.`,
      );
    }

    const resuming = request.sessionMode === 'per_game' && Boolean(request.sessionId);
    const { combinedPrompt } = formatMessagesForHarness(request.messages, resuming);
    const modelName = normalizeAntigravityModel(request.model, request.harnessModel, request.reasoningEffort);

    const args: string[] = [
      '--output-format',
      'json',
      '--model',
      modelName,
      '--disable-slash-commands',
    ];

    if (request.reasoningEffort) {
      args.push('--effort', request.reasoningEffort);
    }

    if (request.toolPolicy === 'none') {
      args.push('--mode', 'plan');
    } else {
      args.push('--sandbox', '--dangerously-skip-permissions');
    }

    if (request.timeoutMs && request.timeoutMs > 0) {
      const timeoutSec = Math.max(5, Math.ceil(request.timeoutMs / 1000));
      args.push('--print-timeout', `${timeoutSec}s`);
    }

    if (resuming && request.sessionId) {
      args.push('--resume', request.sessionId);
    }

    if (request.extraArgs?.length) {
      args.push(...request.extraArgs);
    }

    // Antigravity CLI expects the prompt attached to `-p` / `--print`
    args.push('-p', combinedPrompt);

    const res = await runSubprocess({
      command: binaryPath,
      args,
      cwd: request.cwd,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
    });

    const parsed = parseAntigravityOutput(res.stdout);
    if (res.exitCode !== 0 || parsed.isError) {
      const detail = parsed.errorMessage || res.stderr.trim() || res.stdout.trim() || `exit code ${res.exitCode}`;
      throw new Error(`Antigravity harness error (${modelName}): ${detail.slice(0, 500)}`);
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
