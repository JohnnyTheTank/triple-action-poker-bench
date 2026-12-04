import { createStandardDeck } from './deck.js';
import { HandEvaluator } from './handEvaluator.js';
import { SeededRng } from './rng.js';
import type { CardCode } from './types.js';

export interface EquityResult {
  equity: number;
  wins: number;
  ties: number;
  losses: number;
}

/**
 * Deterministic Monte Carlo equity calculator (ported from triple_action_poker,
 * upgraded with SeededRng for reproducible evaluations and oracle diagnostics).
 */
export class EquityCalculator {
  static calculateEquity(
    pocket: readonly CardCode[],
    boardCards: readonly CardCode[],
    iterations = 200,
    rng: SeededRng = new SeededRng('equity-default'),
  ): EquityResult {
    const used = new Set<CardCode>([...pocket, ...boardCards]);
    const remainingDeck = createStandardDeck().filter((c) => !used.has(c));

    const boardToComplete = Math.max(0, 5 - boardCards.length);
    const opponentCards = 2;
    const neededCards = boardToComplete + opponentCards;

    let wins = 0;
    let ties = 0;
    let losses = 0;

    for (let i = 0; i < iterations; i++) {
      const deck = [...remainingDeck];
      for (let j = deck.length - 1; j > 0 && j >= deck.length - neededCards; j--) {
        const k = rng.nextInt(j + 1);
        [deck[j], deck[k]] = [deck[k], deck[j]];
      }

      const drawn = deck.slice(deck.length - neededCards);
      const completedBoard = [...boardCards, ...drawn.slice(0, boardToComplete)];
      const oppPocket = drawn.slice(boardToComplete);

      const myResult = HandEvaluator.evaluate(pocket, completedBoard);
      const oppResult = HandEvaluator.evaluate(oppPocket, completedBoard);

      if (myResult.score > oppResult.score) wins += 1;
      else if (myResult.score === oppResult.score) ties += 1;
      else losses += 1;
    }

    return {
      equity: (wins + ties * 0.5) / iterations,
      wins,
      ties,
      losses,
    };
  }
}
