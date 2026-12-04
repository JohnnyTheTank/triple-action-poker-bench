import type { BenchmarkConfig, ContestantConfig } from '../types.js';

export interface ScheduledGame {
  gameIndex: number;
  baseSeedIndex: number;
  baseSeed: string;
  seatRotation: number;
  dealerSeatIndex: number;
  lineup: ContestantConfig[];
}

/**
 * Generates a balanced schedule with optional Duplicate Deals:
 * For each base deal seed, rotates the exact same deck/seed across all `tableSize`
 * seat positions so every contestant experiences the exact same cards & seat order!
 */
export function buildMatchSchedule(config: BenchmarkConfig): ScheduledGame[] {
  const tableSize = config.maxPlayers;
  const contestants = config.contestants;
  if (contestants.length < tableSize) {
    throw new Error(
      `Benchmark requires at least ${tableSize} contestants for maxPlayers=${tableSize}, got ${contestants.length}.`,
    );
  }

  const schedule: ScheduledGame[] = [];
  let gameIndex = 0;

  for (let seedIdx = 0; seedIdx < config.baseSeedsCount; seedIdx++) {
    const baseSeed = `${config.seed}:deal-${seedIdx}`;
    // Pick tableSize contestants for this base seed using balanced cyclic stride
    const baseLineup: ContestantConfig[] = [];
    for (let s = 0; s < tableSize; s++) {
      baseLineup.push(contestants[(seedIdx + s) % contestants.length]);
    }

    const rotations = config.duplicateDeals ? tableSize : 1;
    for (let rot = 0; rot < rotations; rot++) {
      const rotatedLineup: ContestantConfig[] = [];
      for (let s = 0; s < tableSize; s++) {
        rotatedLineup.push(baseLineup[(s + rot) % tableSize]);
      }

      schedule.push({
        gameIndex,
        baseSeedIndex: seedIdx,
        baseSeed,
        seatRotation: rot,
        dealerSeatIndex: 0, // Keep dealer seat fixed to 0 while contestants rotate around seats!
        lineup: rotatedLineup,
      });
      gameIndex += 1;
    }
  }

  return schedule;
}
