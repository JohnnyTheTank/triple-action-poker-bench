import { randomBytes } from 'node:crypto';

/**
 * Deterministic PRNG (Mulberry32 + FNV-1a string hash) for 100% reproducible
 * card deals, dealer selection, and split-pot remainder assignment.
 */
export class SeededRng {
  private state: number;
  public readonly seed: string;

  constructor(seed?: string | number) {
    this.seed = seed !== undefined ? String(seed) : randomBytes(16).toString('hex');
    this.state = hashSeed(this.seed);
  }

  /** Returns a float in [0, 1). */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns an integer in [0, maxExclusive). */
  nextInt(maxExclusive: number): number {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError(`maxExclusive must be a positive integer, got ${maxExclusive}`);
    }
    return Math.floor(this.next() * maxExclusive);
  }

  /** Fisher-Yates shuffle returning a new array. */
  shuffle<T>(items: readonly T[]): T[] {
    const arr = [...items];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = this.nextInt(i + 1);
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }

  /** Derives an independent child RNG for a sub-task (e.g. specific hand or bot). */
  fork(label: string | number): SeededRng {
    return new SeededRng(`${this.seed}:${label}`);
  }
}

function hashSeed(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
