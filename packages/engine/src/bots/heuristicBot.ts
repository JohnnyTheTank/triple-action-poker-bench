import { EquityCalculator } from '../equityCalculator.js';
import { HandEvaluator, HandType, RANK_VALUES } from '../handEvaluator.js';
import { SeededRng } from '../rng.js';
import { getBasePayout } from '../rules.js';
import type {
  BoardId,
  CardCode,
  GameAction,
  HandIndex,
  MaskedBoard,
  PlayerView,
  PocketHand,
  Rank,
} from '../types.js';

type BoardRole = 'upside' | 'balanced' | 'made';

const getRankVal = (card: CardCode): number => RANK_VALUES[card[0] as Rank];
const isSuited = (a: CardCode, b: CardCode): boolean => a[1] === b[1];
const isConnected = (a: CardCode, b: CardCode): boolean => Math.abs(getRankVal(a) - getRankVal(b)) <= 2;

export function scorePocketHand(hand: PocketHand): number {
  const v0 = getRankVal(hand[0]);
  const v1 = getRankVal(hand[1]);
  const high = Math.max(v0, v1);
  const low = Math.min(v0, v1);

  let score = high + low;
  if (v0 === v1) score += 20;
  if (isSuited(hand[0], hand[1])) score += 4;
  if (isConnected(hand[0], hand[1])) score += 3;
  if (high >= 12) score += 3;
  if (high === 14) score += 3;
  return score;
}

function getBoardRole(boardId: BoardId): BoardRole {
  if (boardId === 0) return 'upside';
  if (boardId === 1) return 'balanced';
  return 'made';
}

function liveOpponentEquityScale(liveOpponents: number): number {
  if (liveOpponents <= 1) return 1;
  if (liveOpponents === 2) return 0.9;
  if (liveOpponents === 3) return 0.82;
  return 0.74;
}

function estimateStraightPotential(cards: readonly CardCode[]): number {
  const values = [...new Set(cards.map((c) => getRankVal(c)))].sort((a, b) => a - b);
  if (values.includes(14)) values.unshift(1);

  let best = 0;
  for (let start = 0; start < values.length; start++) {
    for (let end = start; end < values.length; end++) {
      const span = values[end] - values[start];
      if (span > 4) break;
      const unique = end - start + 1;
      if (unique >= 4) best = Math.max(best, 1.2);
      else if (unique === 3 && span <= 4) best = Math.max(best, 0.7);
    }
  }
  return best;
}

function estimateDrawPotential(pocketHand: PocketHand, visibleBoardCards: readonly CardCode[]): number {
  const combined = [...pocketHand, ...visibleBoardCards];
  const suitCounts = new Map<string, number>();
  for (const card of combined) {
    suitCounts.set(card[1], (suitCounts.get(card[1]) ?? 0) + 1);
  }

  const maxSuitCount = Math.max(0, ...suitCounts.values());
  const boardHighRank =
    visibleBoardCards.length > 0 ? Math.max(...visibleBoardCards.map((c) => getRankVal(c))) : 0;
  const overcards = pocketHand.filter((c) => getRankVal(c) > boardHighRank).length;

  let score = 0;
  if (maxSuitCount >= 4) score += 1.4;
  else if (maxSuitCount === 3) score += 0.6;

  score += estimateStraightPotential(combined);
  score += overcards * 0.35;

  if (isSuited(pocketHand[0], pocketHand[1])) score += 0.4;
  if (isConnected(pocketHand[0], pocketHand[1])) score += 0.35;
  if (pocketHand[0][0] === pocketHand[1][0]) score += 0.5;
  return score;
}

function getVisibleCards(board: MaskedBoard): CardCode[] {
  if (board.isMystery) return [];
  return board.cards.filter((c): c is CardCode => c !== '??');
}

function scorePocketForBoardRole(hand: PocketHand, board: MaskedBoard, boardId: BoardId): number {
  const visible = getVisibleCards(board);
  const pocketScore = scorePocketHand(hand);
  const drawPotential = estimateDrawPotential(hand, visible);
  const totalCards = hand.length + visible.length;
  const madeResult = board.isMystery || totalCards < 5 ? null : HandEvaluator.evaluate(hand, visible);
  const madeScore = madeResult ? madeResult.score / 100000 : 0;
  const madeType = madeResult?.type ?? 0;

  switch (getBoardRole(boardId)) {
    case 'upside':
      return pocketScore + drawPotential * 5 + madeScore * 0.4;
    case 'balanced':
      return pocketScore + drawPotential * 2.5 + madeScore * 0.8 + madeType * 4;
    case 'made':
      return pocketScore * 0.5 + drawPotential * 0.8 + madeScore * 1.1 + madeType * 10;
  }
}

/**
 * Strong algorithmic baseline bot ported directly from triple_action_poker's AILogic.
 */
export class HeuristicBot {
  private readonly rng: SeededRng;
  private readonly equityIterations: number;

  constructor(seed?: string | number, equityIterations = 180) {
    this.rng = new SeededRng(seed ?? 'heuristic-bot');
    this.equityIterations = equityIterations;
  }

  selectHands(cards: readonly CardCode[]): [PocketHand, PocketHand, PocketHand] {
    const allHands: Array<{ hand: PocketHand; score: number; indices: [number, number] }> = [];
    for (let i = 0; i < cards.length; i++) {
      for (let j = i + 1; j < cards.length; j++) {
        const hand: PocketHand = [cards[i], cards[j]];
        allHands.push({ hand, score: scorePocketHand(hand), indices: [i, j] });
      }
    }

    allHands.sort((a, b) => b.score - a.score);

    const selected: PocketHand[] = [];
    const used = new Set<number>();
    for (const candidate of allHands) {
      if (used.has(candidate.indices[0]) || used.has(candidate.indices[1])) continue;
      selected.push(candidate.hand);
      used.add(candidate.indices[0]);
      used.add(candidate.indices[1]);
      if (selected.length === 3) break;
    }

    if (selected.length < 3) {
      const remaining = cards.filter((_, idx) => !used.has(idx));
      while (selected.length < 3 && remaining.length >= 2) {
        selected.push([remaining.shift()!, remaining.shift()!]);
      }
    }

    return selected as [PocketHand, PocketHand, PocketHand];
  }

  matchHands(pocketHands: readonly PocketHand[], boards: readonly MaskedBoard[]): Record<BoardId, HandIndex> {
    const permutations: readonly [HandIndex, HandIndex, HandIndex][] = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0],
    ];

    let bestPerm = permutations[0];
    let maxScore = -Infinity;

    for (const perm of permutations) {
      let score = 0;
      for (let boardIdx = 0; boardIdx < 3; boardIdx++) {
        score += scorePocketForBoardRole(pocketHands[perm[boardIdx]], boards[boardIdx], boardIdx as BoardId);
      }
      if (score > maxScore) {
        maxScore = score;
        bestPerm = perm;
      }
    }

    return { 0: bestPerm[0], 1: bestPerm[1], 2: bestPerm[2] };
  }

  chooseBet(view: PlayerView): { doubles: BoardId[]; fold: BoardId | null } {
    const legal = view.legalActions.betting!;
    const activeOpponents = view.players.filter((p) => !p.eliminated && p.id !== view.self.id);
    const remainingToAct = activeOpponents.filter((p) => !p.actions.hasActed).length;

    const evaluations = ([0, 1, 2] as BoardId[])
      .filter((bid) => !view.boards[bid].isMystery)
      .map((bid) => {
        const board = view.boards[bid];
        const visibleCards = getVisibleCards(board);
        const matchedIdx = view.self.matches[bid] ?? 0;
        const pocketHand = view.self.pocketHands[matchedIdx];

        const priorDoubleCount = activeOpponents.filter(
          (o) => o.actions.hasActed && o.actions.fold !== bid && o.actions.doubles.includes(bid),
        ).length;
        const priorFoldCount = activeOpponents.filter(
          (o) => o.actions.hasActed && o.actions.fold === bid,
        ).length;
        const liveOpponents = Math.max(
          1,
          activeOpponents.filter((o) => o.actions.fold !== bid).length,
        );

        const role = getBoardRole(bid);
        const { equity } = EquityCalculator.calculateEquity(
          pocketHand,
          visibleCards,
          this.equityIterations,
          this.rng,
        );
        const effectiveEquity = Math.min(1, equity * liveOpponentEquityScale(liveOpponents));
        const result =
          pocketHand.length + visibleCards.length < 5
            ? null
            : HandEvaluator.evaluate(pocketHand, visibleCards);
        const madeType = result?.type ?? null;
        const payout = result ? getBasePayout(result.type) : 1;
        const drawPotential = estimateDrawPotential(pocketHand, visibleCards);
        const pocketQuality = scorePocketHand(pocketHand) / 40;
        const madeStrength = result ? result.type / HandType.RoyalFlush : pocketQuality * 0.5;
        const pressureMultiplier = Math.pow(2, priorDoubleCount) * (1 + Math.max(0, liveOpponents - 1) * 0.2);
        const payoutPressure = payout * pressureMultiplier;
        const aggressionPenalty =
          priorDoubleCount * (0.12 + 0.4 * (1 - effectiveEquity)) +
          0.07 * priorDoubleCount * (liveOpponents > 1 ? 1 : 0);
        const closingBonus = remainingToAct === 0 ? 0.08 : 0;
        const contestedPenalty =
          liveOpponents <= 1 ? 0.22 : Math.min(0.2, (liveOpponents - 1) * 0.05);

        let doubleScore =
          effectiveEquity * 1.06 + madeStrength * 0.38 + closingBonus - aggressionPenalty - contestedPenalty;
        if (madeType !== null && madeType >= HandType.TwoPair) {
          doubleScore += madeType >= HandType.ThreeOfAKind ? 0.14 : 0.11;
        }
        if (role === 'upside') {
          doubleScore += drawPotential * 0.14 + pocketQuality * 0.1 + (effectiveEquity - 0.45) * 0.12;
          if (madeType !== null && madeType <= HandType.Pair) doubleScore -= 0.11;
        } else if (role === 'balanced') {
          doubleScore += drawPotential * 0.16 + madeStrength * 0.12 + (payout - 1) * 0.08;
        } else {
          doubleScore += madeStrength * 0.52 + (payout - 1) * 0.2 - drawPotential * 0.06;
        }

        let foldScore = ((1 - effectiveEquity) * payoutPressure - 1) * 0.42 + priorDoubleCount * 0.14;
        if (role === 'upside') foldScore -= drawPotential * 0.22 + 0.18;
        else if (role === 'balanced') foldScore -= drawPotential * 0.08;
        else foldScore += (payout - 1) * 0.1 - drawPotential * 0.05 + 0.1;

        if (liveOpponents <= 1) foldScore -= 0.3;
        if (priorFoldCount >= 1) foldScore -= 0.08 * priorFoldCount;
        if (effectiveEquity >= 0.56) foldScore = Number.NEGATIVE_INFINITY;
        if (role === 'made' && madeType !== null && madeType >= HandType.Straight) foldScore -= 0.45;

        return { boardId: bid, doubleScore, foldScore, liveOpponents, priorDoubleCount };
      });

    let fold: BoardId | null = null;
    if (legal.canFold && !legal.isNosebleed) {
      const bestFold = [...evaluations].sort((a, b) => b.foldScore - a.foldScore)[0];
      if (
        bestFold &&
        bestFold.foldScore > 0.22 &&
        !(bestFold.liveOpponents <= 1 && bestFold.priorDoubleCount === 0)
      ) {
        fold = bestFold.boardId;
      }
    }

    const doubleCandidates = evaluations
      .filter((e) => e.boardId !== fold)
      .sort((a, b) => b.doubleScore - a.doubleScore);

    const doubles = legal.isNosebleed
      ? doubleCandidates.slice(0, legal.maxDoubles).map((e) => e.boardId)
      : doubleCandidates
          .filter((e) => e.doubleScore > 0.78)
          .slice(0, legal.maxDoubles)
          .map((e) => e.boardId);

    return { doubles, fold };
  }

  chooseAction(view: PlayerView): GameAction | null {
    const legal = view.legalActions;
    if (!legal.canAct || !legal.expectedAction) return null;

    switch (legal.expectedAction) {
      case 'SELECT_HANDS':
        return { type: 'SELECT_HANDS', hands: this.selectHands(legal.selecting!.availableCards) };
      case 'MATCH_BOARD':
        return { type: 'MATCH_BOARD', matches: this.matchHands(legal.matching!.pocketHands, view.boards) };
      case 'BET': {
        const plan = this.chooseBet(view);
        return { type: 'BET', doubles: plan.doubles, fold: plan.fold };
      }
      case 'NEXT_HAND':
        return { type: 'NEXT_HAND' };
    }
  }
}
