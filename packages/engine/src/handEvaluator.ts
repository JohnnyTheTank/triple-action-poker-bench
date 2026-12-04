import type { Card, CardCode, Rank } from './types.js';
import { formatCard, parseCard } from './deck.js';

export enum HandType {
  HighCard = 1,
  Pair = 2,
  TwoPair = 3,
  ThreeOfAKind = 4,
  Straight = 5,
  Flush = 6,
  FullHouse = 7,
  FourOfAKind = 8,
  StraightFlush = 9,
  RoyalFlush = 10,
}

export interface HandResult {
  type: HandType;
  score: number;
  name: string;
  bestCards: CardCode[];
}

export const RANK_VALUES: Record<Rank, number> = {
  '2': 2,
  '3': 3,
  '4': 4,
  '5': 5,
  '6': 6,
  '7': 7,
  '8': 8,
  '9': 9,
  'T': 10,
  'J': 11,
  'Q': 12,
  'K': 13,
  'A': 14,
};

const RANK_DISPLAY: Record<number, string> = {
  2: 'Twos',
  3: 'Threes',
  4: 'Fours',
  5: 'Fives',
  6: 'Sixes',
  7: 'Sevens',
  8: 'Eights',
  9: 'Nines',
  10: 'Tens',
  11: 'Jacks',
  12: 'Queens',
  13: 'Kings',
  14: 'Aces',
};

const RANK_SINGLE: Record<number, string> = {
  2: '2',
  3: '3',
  4: '4',
  5: '5',
  6: '6',
  7: '7',
  8: '8',
  9: '9',
  10: 'T',
  11: 'J',
  12: 'Q',
  13: 'K',
  14: 'A',
};

function computeScore(category: number, ranks: number[]): number {
  const r = [...ranks];
  while (r.length < 5) r.push(0);
  return (
    category * Math.pow(15, 5) +
    r[0] * Math.pow(15, 4) +
    r[1] * Math.pow(15, 3) +
    r[2] * Math.pow(15, 2) +
    r[3] * 15 +
    r[4]
  );
}

function combinations<T>(arr: T[], k: number): T[][] {
  if (k === 0) return [[]];
  if (arr.length < k) return [];
  const result: T[][] = [];
  for (let i = 0; i <= arr.length - k; i++) {
    const rest = combinations(arr.slice(i + 1), k - 1);
    for (const combo of rest) {
      result.push([arr[i], ...combo]);
    }
  }
  return result;
}

export class HandEvaluator {
  static evaluate(pocket: readonly CardCode[], board: readonly CardCode[]): HandResult {
    const pocketCards = pocket.map((c) => parseCard(c));
    const boardCards = board.map((c) => parseCard(c));
    const allCards = [...pocketCards, ...boardCards];
    const bestHand = this.getBestHand(allCards);

    // Canonicalize "board plays" results (exact parity with triple_action_poker)
    if (boardCards.length >= 5) {
      const boardBestHand = this.getBestHand(boardCards);
      if (boardBestHand.score === bestHand.score) {
        return boardBestHand;
      }
    }

    return bestHand;
  }

  static getBestHand(cards: Card[]): HandResult {
    if (cards.length <= 5) {
      return this.evaluate5(cards);
    }

    const combos = combinations(cards, 5);
    let best: HandResult | null = null;
    for (const combo of combos) {
      const result = this.evaluate5(combo);
      if (!best || result.score > best.score) {
        best = result;
      }
    }
    return best!;
  }

  private static evaluate5(cards: Card[]): HandResult {
    const vals = cards.map((c) => RANK_VALUES[c.rank]).sort((a, b) => b - a);
    const suits = cards.map((c) => c.suit);
    const bestCodes = cards.map((c) => formatCard(c));

    const isFlush = suits.every((s) => s === suits[0]);
    const isStraight = this.isStraight5(vals);

    let straightHigh = vals[0];
    if (isStraight && vals[0] === 14 && vals[1] === 5) {
      straightHigh = 5;
    }

    if (isFlush && isStraight) {
      if (straightHigh === 14) {
        return {
          type: HandType.RoyalFlush,
          score: computeScore(10, [14]),
          name: 'Royal Flush',
          bestCards: bestCodes,
        };
      }
      return {
        type: HandType.StraightFlush,
        score: computeScore(9, [straightHigh]),
        name: `Straight Flush, ${RANK_SINGLE[straightHigh]}-high`,
        bestCards: bestCodes,
      };
    }

    const counts = new Map<number, number>();
    for (const v of vals) {
      counts.set(v, (counts.get(v) || 0) + 1);
    }

    const groups = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0]);
    const pattern = groups.map((g) => g[1]).join('');

    if (pattern.startsWith('4')) {
      const quad = groups[0][0];
      const kicker = groups[1][0];
      return {
        type: HandType.FourOfAKind,
        score: computeScore(8, [quad, kicker]),
        name: `Four ${RANK_DISPLAY[quad]}, ${RANK_SINGLE[kicker]} kicker`,
        bestCards: bestCodes,
      };
    }

    if (pattern === '32') {
      const trips = groups[0][0];
      const pair = groups[1][0];
      return {
        type: HandType.FullHouse,
        score: computeScore(7, [trips, pair]),
        name: `Full House, ${RANK_DISPLAY[trips]} over ${RANK_DISPLAY[pair]}`,
        bestCards: bestCodes,
      };
    }

    if (isFlush) {
      return {
        type: HandType.Flush,
        score: computeScore(6, vals),
        name: `Flush, ${vals.map((v) => RANK_SINGLE[v]).join('-')}`,
        bestCards: bestCodes,
      };
    }

    if (isStraight) {
      return {
        type: HandType.Straight,
        score: computeScore(5, [straightHigh]),
        name: `Straight, ${RANK_SINGLE[straightHigh]}-high`,
        bestCards: bestCodes,
      };
    }

    if (pattern.startsWith('3')) {
      const trips = groups[0][0];
      const kickers = groups.slice(1).map((g) => g[0]).sort((a, b) => b - a);
      return {
        type: HandType.ThreeOfAKind,
        score: computeScore(4, [trips, kickers[0], kickers[1]]),
        name: `Three ${RANK_DISPLAY[trips]}, ${kickers.map((k) => RANK_SINGLE[k]).join('-')}`,
        bestCards: bestCodes,
      };
    }

    if (pattern === '221') {
      const highPair = groups[0][0];
      const lowPair = groups[1][0];
      const kicker = groups[2][0];
      return {
        type: HandType.TwoPair,
        score: computeScore(3, [highPair, lowPair, kicker]),
        name: `Two Pair, ${RANK_DISPLAY[highPair]} and ${RANK_DISPLAY[lowPair]}`,
        bestCards: bestCodes,
      };
    }

    if (pattern.startsWith('2')) {
      const pair = groups[0][0];
      const kickers = groups.slice(1).map((g) => g[0]).sort((a, b) => b - a);
      return {
        type: HandType.Pair,
        score: computeScore(2, [pair, kickers[0], kickers[1], kickers[2]]),
        name: `Pair of ${RANK_DISPLAY[pair]}, ${kickers.map((k) => RANK_SINGLE[k]).join('-')}`,
        bestCards: bestCodes,
      };
    }

    return {
      type: HandType.HighCard,
      score: computeScore(1, vals),
      name: `High Card ${RANK_SINGLE[vals[0]]}`,
      bestCards: bestCodes,
    };
  }

  private static isStraight5(sortedDesc: number[]): boolean {
    const isNormal = sortedDesc.every((v, i) => i === 0 || sortedDesc[i - 1] - v === 1);
    if (isNormal) return true;
    if (
      sortedDesc[0] === 14 &&
      sortedDesc[1] === 5 &&
      sortedDesc[2] === 4 &&
      sortedDesc[3] === 3 &&
      sortedDesc[4] === 2
    ) {
      return true;
    }
    return false;
  }
}
