import type { Card, CardCode, Rank, Suit } from './types.js';
import { SeededRng } from './rng.js';

export const SUITS: readonly Suit[] = ['H', 'D', 'C', 'S'] as const;
export const RANKS: readonly Rank[] = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'] as const;

const VALID_RANKS = new Set<string>(RANKS);
const VALID_SUITS = new Set<string>(SUITS);

export function formatCard(card: Card): CardCode {
  return `${card.rank}${card.suit}` as CardCode;
}

export function parseCard(input: CardCode | Card | { rank: string; suit: string } | string): Card {
  if (typeof input === 'object' && input !== null) {
    const rank = String(input.rank).toUpperCase();
    const suit = String(input.suit).toUpperCase();
    if (!VALID_RANKS.has(rank) || !VALID_SUITS.has(suit)) {
      throw new Error(`Invalid card object: ${JSON.stringify(input)}`);
    }
    return { rank: rank as Rank, suit: suit as Suit };
  }
  const trimmed = String(input).trim().toUpperCase();
  if (trimmed.length !== 2) {
    throw new Error(`Invalid card code: "${input}"`);
  }
  const rank = trimmed[0];
  const suit = trimmed[1];
  if (!VALID_RANKS.has(rank) || !VALID_SUITS.has(suit)) {
    throw new Error(`Invalid card code: "${input}"`);
  }
  return { rank: rank as Rank, suit: suit as Suit };
}

export function normalizeCardCode(input: CardCode | Card | { rank: string; suit: string } | string): CardCode | null {
  try {
    return formatCard(parseCard(input));
  } catch {
    return null;
  }
}

export function createStandardDeck(): CardCode[] {
  const cards: CardCode[] = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      cards.push(`${rank}${suit}` as CardCode);
    }
  }
  return cards;
}

export class Deck {
  private cards: CardCode[] = [];

  constructor(private readonly rng: SeededRng) {
    this.reset();
  }

  reset(): void {
    this.cards = createStandardDeck();
  }

  shuffle(): void {
    this.cards = this.rng.shuffle(this.cards);
  }

  deal(count: number): CardCode[] {
    if (this.cards.length < count) {
      throw new Error(`Not enough cards in deck: requested ${count}, remaining ${this.cards.length}`);
    }
    return this.cards.splice(0, count);
  }

  get remaining(): number {
    return this.cards.length;
  }
}
