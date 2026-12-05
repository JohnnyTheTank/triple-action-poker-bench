import type { BenchmarkConfig } from '../types.js';
import { HarnessRegistry, resolveContestantHarnessId } from './registry.js';
import type { HarnessHealthStatus, HarnessId } from './types.js';

export interface PreflightResult {
  ok: boolean;
  statuses: HarnessHealthStatus[];
  missing: HarnessHealthStatus[];
}

/**
 * Checks health of all harnesses registered in the registry (or only those
 * required by a specific BenchmarkConfig when provided).
 */
export async function checkHarnessesHealth(
  registry: HarnessRegistry,
  config?: BenchmarkConfig,
): Promise<PreflightResult> {
  const targets = new Map<HarnessId, { binaryPath?: string }>();

  if (config) {
    for (const contestant of config.contestants) {
      const harnessId = resolveContestantHarnessId(contestant, config.defaultHarness);
      if (!harnessId) continue;
      if (!targets.has(harnessId)) {
        targets.set(harnessId, { binaryPath: contestant.binaryPath });
      }
    }
  } else {
    for (const h of registry.list()) {
      targets.set(h.id, {});
    }
  }

  const statuses: HarnessHealthStatus[] = [];
  for (const [harnessId, opts] of targets.entries()) {
    const harness = registry.get(harnessId);
    if (!harness) {
      statuses.push({
        harnessId,
        displayName: harnessId,
        available: false,
        binaryPath: null,
        version: null,
        authStatus: 'unknown',
        details: `Harness "${harnessId}" is not registered.`,
      });
      continue;
    }
    statuses.push(await harness.checkHealth(opts));
  }

  const missing = statuses.filter((s) => !s.available);
  return {
    ok: missing.length === 0,
    statuses,
    missing,
  };
}

export function formatHealthReport(statuses: HarnessHealthStatus[]): string {
  const lines: string[] = [
    'Agent Harness Doctor',
    '====================',
  ];
  for (const s of statuses) {
    const icon = s.available ? '[OK]  ' : '[MISS]';
    const bin = s.binaryPath ?? 'not found';
    lines.push(`${icon} ${s.displayName.padEnd(18)} (${s.harnessId.padEnd(11)})  ${s.details}`);
    lines.push(`       Binary: ${bin}  |  Auth: ${s.authStatus}`);
    if (!s.available && s.installHint) {
      lines.push(`       Fix:    ${s.installHint}`);
    }
  }
  return lines.join('\n');
}
