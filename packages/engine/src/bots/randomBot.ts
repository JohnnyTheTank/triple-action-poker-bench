import { SeededRng } from '../rng.js';
import type { BoardId, GameAction, HandIndex, PlayerView, PocketHand } from '../types.js';

const MATCH_PERMUTATIONS: readonly [HandIndex, HandIndex, HandIndex][] = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
];

/**
 * Baseline lower-bound bot: picks uniformly random legal actions.
 */
export class RandomBot {
  private readonly rng: SeededRng;

  constructor(seed?: string | number) {
    this.rng = new SeededRng(seed ?? 'random-bot');
  }

  chooseAction(view: PlayerView): GameAction | null {
    const legal = view.legalActions;
    if (!legal.canAct || !legal.expectedAction) return null;

    switch (legal.expectedAction) {
      case 'SELECT_HANDS': {
        const shuffled = this.rng.shuffle(legal.selecting!.availableCards);
        const hands: [PocketHand, PocketHand, PocketHand] = [
          [shuffled[0], shuffled[1]],
          [shuffled[2], shuffled[3]],
          [shuffled[4], shuffled[5]],
        ];
        return { type: 'SELECT_HANDS', hands };
      }

      case 'MATCH_BOARD': {
        const perm = MATCH_PERMUTATIONS[this.rng.nextInt(MATCH_PERMUTATIONS.length)];
        return {
          type: 'MATCH_BOARD',
          matches: { 0: perm[0], 1: perm[1], 2: perm[2] },
        };
      }

      case 'BET': {
        const b = legal.betting!;
        let fold: BoardId | null = null;
        if (b.canFold && b.foldableBoards.length > 0 && this.rng.next() < 0.25) {
          fold = b.foldableBoards[this.rng.nextInt(b.foldableBoards.length)];
        }

        const eligibleDoubles = b.doublableBoards.filter((id) => id !== fold);
        const maxPossible = Math.min(b.maxDoubles, eligibleDoubles.length);
        const minRequired = Math.min(b.minDoubles, maxPossible);
        const targetCount =
          minRequired === maxPossible
            ? minRequired
            : minRequired + this.rng.nextInt(maxPossible - minRequired + 1);
        const doubles = this.rng.shuffle(eligibleDoubles).slice(0, targetCount);

        return { type: 'BET', doubles, fold };
      }

      case 'NEXT_HAND':
        return { type: 'NEXT_HAND' };
    }
  }
}
