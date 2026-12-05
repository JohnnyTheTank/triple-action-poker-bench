import fs from 'node:fs';
import path from 'node:path';
import {
  formatMessagesForHarness,
  parseNdjsonLines,
  probeBinaryVersion,
  resolveCliBinary,
  runSubprocess,
} from './processRunner.js';
import type { AgentHarness, HarnessHealthStatus, HarnessTurnRequest, HarnessTurnResult } from './types.js';

function normalizeOpenCodeModel(model: string, harnessModel?: string, reasoningEffort?: string): {
  fullModel: string;
  openRouterSlug: string | null;
} {
  const base = harnessModel?.trim()
    ? harnessModel.trim()
    : /^(openrouter|ollama|lmstudio|bedrock|vertex)\//i.test(model.trim())
      ? model.trim()
      : `openrouter/${model.trim()}`;

  const withoutVariant = base.split('#')[0];
  const openRouterSlug = /^openrouter\//i.test(withoutVariant)
    ? withoutVariant.replace(/^openrouter\//i, '')
    : null;

  const fullModel = reasoningEffort && !base.includes('#') ? `${base}#${reasoningEffort}` : base;
  return { fullModel, openRouterSlug };
}

function ensureSeatOpenCodeConfig(
  cwd: string,
  toolPolicy: HarnessTurnRequest['toolPolicy'],
  openRouterSlug: string | null,
): void {
  const configPath = path.join(cwd, 'opencode.json');
  const permission =
    toolPolicy === 'none'
      ? { '*': 'deny' }
      : { bash: 'allow', read: 'allow', write: 'allow', edit: 'allow' };

  const cfg: Record<string, unknown> = {
    $schema: 'https://opencode.ai/config.json',
    permission,
  };

  if (openRouterSlug) {
    const apiKey = process.env.OPENROUTER_API_KEY?.trim();
    cfg.provider = {
      openrouter: {
        options: {
          apiKey: apiKey || '{env:OPENROUTER_API_KEY}',
        },
        models: {
          [openRouterSlug]: {
            name: openRouterSlug,
            reasoning: true,
            variants: {
              low: { reasoning: { effort: 'low' } },
              medium: { reasoning: { effort: 'medium' } },
              high: { reasoning: { effort: 'high' } },
            },
          },
        },
      },
    };
  }

  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function parseOpenCodeOutput(stdout: string): {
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
    if (typeof ev.sessionID === 'string') sessionId = ev.sessionID;
    else if (typeof ev.session_id === 'string') sessionId = ev.session_id;

    const part = (ev.part && typeof ev.part === 'object' ? ev.part : ev) as Record<string, unknown>;
    const evType = String(ev.type ?? part.type ?? '');

    if (evType === 'text') {
      const txt = typeof part.text === 'string' ? part.text : typeof ev.text === 'string' ? ev.text : '';
      if (txt) textParts.push(txt);
    } else if (evType === 'reasoning' || evType === 'thinking') {
      const r = typeof part.text === 'string' ? part.text : typeof ev.text === 'string' ? ev.text : '';
      if (r) reasoningParts.push(r);
    } else if (evType === 'step_finish' || evType === 'result') {
      const tokens = (part.tokens ?? ev.tokens ?? ev.usage ?? {}) as Record<string, unknown>;
      const input = Number(tokens.input ?? tokens.input_tokens ?? tokens.prompt_tokens ?? 0) || 0;
      const output = Number(tokens.output ?? tokens.output_tokens ?? tokens.completion_tokens ?? 0) || 0;
      const reasoningTok = Number(tokens.reasoning ?? 0) || 0;
      const cacheRead = Number((tokens.cache as Record<string, unknown> | undefined)?.read ?? 0) || 0;
      promptTokens += input + cacheRead;
      completionTokens += output + reasoningTok;
      totalTokens += Number(tokens.total ?? 0) || input + cacheRead + output + reasoningTok;
      costUsd += Number(part.cost ?? ev.cost ?? ev.total_cost_usd ?? 0) || 0;
      if (typeof ev.result === 'string' && textParts.length === 0) {
        textParts.push(ev.result);
      }
    } else if (evType === 'error') {
      const errObj = ev.error;
      errorMessage =
        typeof errObj === 'string'
          ? errObj
          : errObj && typeof errObj === 'object'
            ? String((errObj as Record<string, unknown>).message ?? JSON.stringify(errObj))
            : String(ev.message ?? 'OpenCode returned an error');
    }
  }

  return {
    content: textParts.join('').trim(),
    reasoning: reasoningParts.length ? reasoningParts.join('\n\n').trim() : null,
    promptTokens,
    completionTokens,
    totalTokens: totalTokens || promptTokens + completionTokens,
    costUsd,
    sessionId,
    errorMessage,
  };
}

export class OpenCodeHarness implements AgentHarness {
  public readonly id = 'opencode' as const;
  public readonly displayName = 'OpenCode';
  public readonly binaryEnvVar = 'HARNESS_OPENCODE_BIN';
  public readonly defaultBinary = 'opencode';

  async checkHealth(options?: { binaryPath?: string }): Promise<HarnessHealthStatus> {
    const binaryPath = resolveCliBinary(this.defaultBinary, this.binaryEnvVar, options?.binaryPath);
    const hasOpenRouterKey = Boolean(process.env.OPENROUTER_API_KEY);
    if (!binaryPath) {
      return {
        harnessId: this.id,
        displayName: this.displayName,
        available: false,
        binaryPath: null,
        version: null,
        authStatus: hasOpenRouterKey ? 'ok' : 'missing',
        details: 'OpenCode CLI (`opencode`) not found in PATH.',
        installHint: 'Install via `brew install opencode` or `curl -fsSL https://opencode.ai/install | bash`, or set HARNESS_OPENCODE_BIN',
      };
    }

    const version = await probeBinaryVersion(binaryPath, ['--version']);
    return {
      harnessId: this.id,
      displayName: this.displayName,
      available: true,
      binaryPath,
      version,
      authStatus: hasOpenRouterKey ? 'ok' : 'unknown',
      details: version
        ? `Ready (${version})${hasOpenRouterKey ? ' · OPENROUTER_API_KEY set' : ''}`
        : 'Binary found',
    };
  }

  async completeTurn(request: HarnessTurnRequest): Promise<HarnessTurnResult> {
    const binaryPath = resolveCliBinary(this.defaultBinary, this.binaryEnvVar, request.binaryPath);
    if (!binaryPath) {
      throw new Error(
        `OpenCode CLI ("${request.binaryPath ?? this.defaultBinary}") not found. Install OpenCode or set ${this.binaryEnvVar}.`,
      );
    }

    const resuming = request.sessionMode === 'per_game' && Boolean(request.sessionId);
    const { combinedPrompt } = formatMessagesForHarness(request.messages, resuming);
    const { fullModel: modelName, openRouterSlug } = normalizeOpenCodeModel(
      request.model,
      request.harnessModel,
      request.reasoningEffort,
    );

    ensureSeatOpenCodeConfig(request.cwd, request.toolPolicy, openRouterSlug);

    const args: string[] = ['run', '--standalone', '--model', modelName, '--format', 'json', '--thinking'];

    if (request.sessionMode === 'stateless') {
      args.push('--archived');
    }

    if (request.toolPolicy === 'sandboxed') {
      args.push('--auto');
    }

    if (resuming && request.sessionId) {
      args.push('--session', request.sessionId);
    }

    if (request.extraArgs?.length) {
      args.push(...request.extraArgs);
    }

    // Pass prompt via stdin so long game state + history prompts never hit CLI arg length limits
    const res = await runSubprocess({
      command: binaryPath,
      args,
      cwd: request.cwd,
      stdin: combinedPrompt,
      timeoutMs: request.timeoutMs,
      signal: request.signal,
    });

    const parsed = parseOpenCodeOutput(res.stdout);
    if (res.exitCode !== 0 || parsed.errorMessage) {
      const detail = parsed.errorMessage || res.stderr.trim() || res.stdout.trim() || `exit code ${res.exitCode}`;
      throw new Error(`OpenCode harness error (${modelName}): ${detail.slice(0, 500)}`);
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
