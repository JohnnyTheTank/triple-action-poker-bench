import {
  formatMessagesForHarness,
  parseNdjsonLines,
  probeBinaryVersion,
  resolveCliBinary,
  runSubprocess,
} from './processRunner.js';
import type { AgentHarness, HarnessHealthStatus, HarnessTurnRequest, HarnessTurnResult } from './types.js';

function normalizeClaudeModel(model: string, harnessModel?: string): string {
  if (harnessModel?.trim()) return harnessModel.trim();
  return model.replace(/^anthropic\//i, '').trim();
}

function parseClaudeOutput(stdout: string): {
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

  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      envelope = parsed as Record<string, unknown>;
    }
  } catch {
    // Fallback: parse NDJSON lines and pick the final "result" event
    const events = parseNdjsonLines(trimmed);
    for (let i = events.length - 1; i >= 0; i--) {
      if (events[i].type === 'result' || 'result' in events[i]) {
        envelope = events[i];
        break;
      }
    }
  }

  if (!envelope) {
    return {
      content: trimmed,
      reasoning: null,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costUsd: 0,
      isError: false,
    };
  }

  const isError = envelope.is_error === true;
  let content = '';
  if (envelope.structured_output && typeof envelope.structured_output === 'object') {
    content = JSON.stringify(envelope.structured_output);
  } else if (typeof envelope.result === 'string') {
    content = envelope.result;
  } else if (envelope.result && typeof envelope.result === 'object') {
    content = JSON.stringify(envelope.result);
  }

  const usage = (envelope.usage ?? {}) as Record<string, unknown>;
  const inputTokens = Number(usage.input_tokens ?? 0) || 0;
  const cacheCreate = Number(usage.cache_creation_input_tokens ?? 0) || 0;
  const cacheRead = Number(usage.cache_read_input_tokens ?? 0) || 0;
  const promptTokens = inputTokens + cacheCreate + cacheRead;
  const completionTokens = Number(usage.output_tokens ?? 0) || 0;
  const totalTokens = promptTokens + completionTokens;
  const costUsd = Number(envelope.total_cost_usd ?? envelope.cost_usd ?? 0) || 0;
  const sessionId = typeof envelope.session_id === 'string' ? envelope.session_id : undefined;

  const reasoning =
    typeof envelope.thinking === 'string'
      ? envelope.thinking
      : typeof envelope.reasoning === 'string'
        ? envelope.reasoning
        : null;

  return {
    content,
    reasoning,
    promptTokens,
    completionTokens,
    totalTokens,
    costUsd,
    sessionId,
    isError,
    errorMessage: isError ? (typeof envelope.result === 'string' ? envelope.result : 'Claude Code returned an error') : undefined,
  };
}

export class ClaudeCodeHarness implements AgentHarness {
  public readonly id = 'claude-code' as const;
  public readonly displayName = 'Claude Code';
  public readonly binaryEnvVar = 'HARNESS_CLAUDE_CODE_BIN';
  public readonly defaultBinary = 'claude';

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
        details: 'Claude Code CLI (`claude`) not found in PATH.',
        installHint: 'Install Claude Code CLI or set HARNESS_CLAUDE_CODE_BIN=/path/to/claude',
      };
    }

    const version = await probeBinaryVersion(binaryPath, ['--version']);
    return {
      harnessId: this.id,
      displayName: this.displayName,
      available: true,
      binaryPath,
      version,
      authStatus: process.env.ANTHROPIC_API_KEY ? 'ok' : 'unknown',
      details: version ? `Ready (${version})` : 'Binary found',
    };
  }

  async completeTurn(request: HarnessTurnRequest): Promise<HarnessTurnResult> {
    const binaryPath = resolveCliBinary(this.defaultBinary, this.binaryEnvVar, request.binaryPath);
    if (!binaryPath) {
      throw new Error(
        `Claude Code CLI ("${request.binaryPath ?? this.defaultBinary}") not found. Install Claude Code or set ${this.binaryEnvVar}.`,
      );
    }

    const resuming = request.sessionMode === 'per_game' && Boolean(request.sessionId);
    const { systemPrompt, userPrompt } = formatMessagesForHarness(request.messages, resuming);
    const modelName = normalizeClaudeModel(request.model, request.harnessModel);

    const args: string[] = [
      '-p',
      '--output-format',
      'json',
      '--model',
      modelName,
      '--safe-mode',
      '--disable-slash-commands',
      '--no-chrome',
    ];

    if (request.reasoningEffort) {
      args.push('--effort', request.reasoningEffort);
    }

    if (request.toolPolicy === 'none') {
      args.push('--tools', '', '--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}');
    } else {
      args.push('--permission-mode', 'dontAsk', '--permission-prompts', 'none');
    }

    if (resuming && request.sessionId) {
      args.push('--resume', request.sessionId);
    } else {
      if (systemPrompt) {
        args.push('--system-prompt', systemPrompt);
      }
      if (request.sessionMode === 'stateless') {
        args.push('--no-session-persistence');
      }
    }

    if (request.extraArgs?.length) {
      args.push(...request.extraArgs);
    }

    const res = await runSubprocess({
      command: binaryPath,
      args,
      cwd: request.cwd,
      stdin: userPrompt,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
    });

    const parsed = parseClaudeOutput(res.stdout);
    if (res.exitCode !== 0 || parsed.isError) {
      const detail = parsed.errorMessage || res.stderr.trim() || res.stdout.trim() || `exit code ${res.exitCode}`;
      throw new Error(`Claude Code harness error (${modelName}): ${detail.slice(0, 500)}`);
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
