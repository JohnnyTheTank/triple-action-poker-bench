import type { ChatMessage } from '../providers/openrouter.js';

export type BuiltinHarnessId = 'claude-code' | 'antigravity' | 'opencode' | 'codex' | 'openrouter';
export type HarnessId = BuiltinHarnessId | (string & {});

export type HarnessToolPolicy = 'none' | 'sandboxed';
export type HarnessSessionMode = 'stateless' | 'per_game';

export interface HarnessTurnRequest {
  /** Canonical model identifier (e.g. "anthropic/claude-opus-5.5") */
  model: string;
  /** Optional harness-specific model override (e.g. "opus" or "openrouter/openai/gpt-6.2-astra") */
  harnessModel?: string;
  messages: ChatMessage[];
  reasoningEffort?: 'low' | 'medium' | 'high';
  maxTokens?: number;
  temperature?: number;
  toolPolicy: HarnessToolPolicy;
  sessionMode: HarnessSessionMode;
  /** Active harness session ID when sessionMode === 'per_game' */
  sessionId?: string;
  /** Isolated temporary working directory dedicated to this seat */
  cwd: string;
  /** Optional explicit CLI binary path override */
  binaryPath?: string;
  /** Optional extra CLI flags appended verbatim */
  extraArgs?: string[];
  /** Hard wall-clock timeout in ms */
  timeoutMs?: number;
  /** External abort signal (shot-clock deadline) */
  signal?: AbortSignal;
}

export interface HarnessTurnResult {
  content: string;
  reasoning: string | null;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  costUsd: number;
  latencyMs: number;
  sessionId?: string;
  rawStdout?: string;
}

export interface HarnessHealthStatus {
  harnessId: HarnessId;
  displayName: string;
  available: boolean;
  binaryPath: string | null;
  version: string | null;
  authStatus: 'ok' | 'missing' | 'unknown';
  details: string;
  installHint?: string;
}

export interface AgentHarness {
  readonly id: HarnessId;
  readonly displayName: string;
  readonly binaryEnvVar?: string;
  readonly defaultBinary?: string;
  checkHealth(options?: { binaryPath?: string }): Promise<HarnessHealthStatus>;
  completeTurn(request: HarnessTurnRequest): Promise<HarnessTurnResult>;
  cleanupSession?(sessionId: string): Promise<void>;
}
