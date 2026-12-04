import { z } from 'zod';
import { normalizeCardCode } from './deck.js';
import { GAME_CONFIG, GAME_RULES } from './rules.js';
import type {
  Board,
  BoardId,
  CardCode,
  EngineResult,
  GameAction,
  HandIndex,
  PocketHand,
} from './types.js';

const CardInputSchema = z.union([
  z.string(),
  z.object({
    rank: z.string(),
    suit: z.string(),
  }),
]);

const BoardIdSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);
const HandIndexSchema = z.union([z.literal(0), z.literal(1), z.literal(2)]);

const RawSelectHandsSchema = z.object({
  type: z.literal('SELECT_HANDS'),
  hands: z.array(z.tuple([CardInputSchema, CardInputSchema])).length(3),
});

const RawMatchBoardSchema = z.object({
  type: z.literal('MATCH_BOARD'),
  matches: z.object({
    0: HandIndexSchema,
    1: HandIndexSchema,
    2: HandIndexSchema,
  }),
});

const RawBetSchema = z.object({
  type: z.literal('BET'),
  doubles: z.array(BoardIdSchema),
  fold: z.nullable(BoardIdSchema).optional().default(null),
});

const RawNextHandSchema = z.object({
  type: z.literal('NEXT_HAND'),
});

export function parseGameAction(raw: unknown): EngineResult<GameAction> {
  if (!raw || typeof raw !== 'object' || !('type' in raw)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_SCHEMA',
        message: 'Action must be an object with a "type" field.',
      },
    };
  }

  const type = (raw as { type?: unknown }).type;
  switch (type) {
    case 'SELECT_HANDS': {
      const parsed = RawSelectHandsSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'INVALID_SCHEMA',
            message: 'SELECT_HANDS requires "hands": [[c1, c2], [c3, c4], [c5, c6]].',
            details: { issues: parsed.error.issues },
          },
        };
      }
      const normalizedHands: PocketHand[] = [];
      for (const pair of parsed.data.hands) {
        const c0 = normalizeCardCode(pair[0]);
        const c1 = normalizeCardCode(pair[1]);
        if (!c0 || !c1) {
          return {
            ok: false,
            error: {
              code: 'INVALID_CARD_SELECTION',
              message: `Invalid card format in pocket hand: ${JSON.stringify(pair)}`,
            },
          };
        }
        normalizedHands.push([c0, c1]);
      }
      return {
        ok: true,
        value: {
          type: 'SELECT_HANDS',
          hands: normalizedHands as [PocketHand, PocketHand, PocketHand],
        },
      };
    }

    case 'MATCH_BOARD': {
      // Allow string keys ("0", "1", "2") or numeric keys in JSON
      const candidate = raw as { type: 'MATCH_BOARD'; matches?: Record<string, unknown> };
      const normalizedMatches =
        candidate.matches && typeof candidate.matches === 'object'
          ? {
              0: Number(candidate.matches['0']),
              1: Number(candidate.matches['1']),
              2: Number(candidate.matches['2']),
            }
          : candidate.matches;
      const parsed = RawMatchBoardSchema.safeParse({
        type: 'MATCH_BOARD',
        matches: normalizedMatches,
      });
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'INVALID_SCHEMA',
            message: 'MATCH_BOARD requires "matches": { "0": 0|1|2, "1": 0|1|2, "2": 0|1|2 }.',
            details: { issues: parsed.error.issues },
          },
        };
      }
      return {
        ok: true,
        value: {
          type: 'MATCH_BOARD',
          matches: parsed.data.matches as Record<BoardId, HandIndex>,
        },
      };
    }

    case 'BET': {
      const parsed = RawBetSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'INVALID_SCHEMA',
            message: 'BET requires "doubles": Array<0|1|2> and optional "fold": 0|1|2|null.',
            details: { issues: parsed.error.issues },
          },
        };
      }
      return {
        ok: true,
        value: {
          type: 'BET',
          doubles: parsed.data.doubles as BoardId[],
          fold: (parsed.data.fold ?? null) as BoardId | null,
        },
      };
    }

    case 'NEXT_HAND': {
      const parsed = RawNextHandSchema.safeParse(raw);
      if (!parsed.success) {
        return {
          ok: false,
          error: {
            code: 'INVALID_SCHEMA',
            message: 'Invalid NEXT_HAND payload.',
          },
        };
      }
      return { ok: true, value: { type: 'NEXT_HAND' } };
    }

    default:
      return {
        ok: false,
        error: {
          code: 'INVALID_SCHEMA',
          message: `Unknown action type "${String(type)}". Expected SELECT_HANDS, MATCH_BOARD, BET, or NEXT_HAND.`,
        },
      };
  }
}

export function validatePocketSelection(
  dealtHand: readonly CardCode[],
  hands: readonly PocketHand[],
): EngineResult<{ discardedCard: CardCode }> {
  if (hands.length !== GAME_CONFIG.POCKET_HANDS_COUNT) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CARD_SELECTION',
        message: `Expected exactly ${GAME_CONFIG.POCKET_HANDS_COUNT} pocket hands, got ${hands.length}.`,
      },
    };
  }

  const available = new Map<CardCode, number>();
  for (const card of dealtHand) {
    available.set(card, (available.get(card) ?? 0) + 1);
  }

  for (const pocket of hands) {
    for (const card of pocket) {
      const count = available.get(card) ?? 0;
      if (count <= 0) {
        return {
          ok: false,
          error: {
            code: 'INVALID_CARD_SELECTION',
            message: `Card "${card}" is either not in your dealt hand (${dealtHand.join(', ')}) or used more than once.`,
            details: { card, dealtHand },
          },
        };
      }
      available.set(card, count - 1);
    }
  }

  const remaining: CardCode[] = [];
  for (const [card, count] of available.entries()) {
    for (let i = 0; i < count; i++) remaining.push(card);
  }

  if (remaining.length !== 1) {
    return {
      ok: false,
      error: {
        code: 'INVALID_CARD_SELECTION',
        message: `Selection must leave exactly 1 discarded card from the 7 dealt cards, left ${remaining.length}.`,
      },
    };
  }

  return { ok: true, value: { discardedCard: remaining[0] } };
}

export function validateMatchPermutation(
  matches: Record<BoardId, HandIndex>,
): EngineResult<true> {
  const values = [matches[0], matches[1], matches[2]];
  if (new Set(values).size !== 3 || !values.every((v) => v === 0 || v === 1 || v === 2)) {
    return {
      ok: false,
      error: {
        code: 'INVALID_MATCH_PERMUTATION',
        message: `Board assignments must be a permutation of [0, 1, 2], got [${values.join(', ')}].`,
        details: { matches },
      },
    };
  }
  return { ok: true, value: true };
}

export function validateBetAction(params: {
  doubles: readonly BoardId[];
  fold: BoardId | null;
  playerCount: number;
  isNosebleed: boolean;
  boards: readonly Board[];
}): EngineResult<{ doubles: BoardId[]; fold: BoardId | null }> {
  const { doubles, fold, playerCount, isNosebleed, boards } = params;

  if (new Set(doubles).size !== doubles.length) {
    return {
      ok: false,
      error: {
        code: 'DUPLICATE_DOUBLE',
        message: `Doubles array contains duplicate board IDs: [${doubles.join(', ')}].`,
      },
    };
  }

  for (const boardId of doubles) {
    if (boards[boardId]?.isMystery) {
      return {
        ok: false,
        error: {
          code: 'CANNOT_DOUBLE_MYSTERY_BOARD',
          message: `Board ${boardId} is a Mystery Board and cannot be doubled explicitly (it uses the automatic mystery multiplier).`,
          details: { boardId },
        },
      };
    }
  }

  if (fold !== null) {
    if (isNosebleed) {
      return {
        ok: false,
        error: {
          code: 'FOLD_NOT_ALLOWED_NOSEBLEED',
          message: 'Folding is disabled on nosebleed hands.',
        },
      };
    }
    if (!GAME_RULES.CAN_FOLD(playerCount)) {
      return {
        ok: false,
        error: {
          code: 'FOLD_NOT_ALLOWED_HEADS_UP',
          message: 'Folding is not allowed in 2-player (heads-up) hands.',
        },
      };
    }
    if (boards[fold]?.isMystery) {
      return {
        ok: false,
        error: {
          code: 'CANNOT_FOLD_MYSTERY_BOARD',
          message: `Board ${fold} is a Mystery Board and cannot be folded.`,
          details: { boardId: fold },
        },
      };
    }
    if (doubles.includes(fold)) {
      return {
        ok: false,
        error: {
          code: 'CANNOT_DOUBLE_AND_FOLD_SAME_BOARD',
          message: `Cannot both double and fold board ${fold}.`,
          details: { boardId: fold },
        },
      };
    }
  }

  const maxDoubles = GAME_RULES.MAX_DOUBLES_PER_PLAYER(playerCount);
  const eligibleBoardCount = boards.filter((b) => !b.isMystery).length;
  const effectiveMaxDoubles = Math.min(maxDoubles, eligibleBoardCount);

  if (isNosebleed) {
    if (doubles.length !== effectiveMaxDoubles) {
      return {
        ok: false,
        error: {
          code: 'EXACT_DOUBLES_REQUIRED_NOSEBLEED',
          message: `Nosebleed requires doubling exactly ${effectiveMaxDoubles} eligible board(s), received ${doubles.length}.`,
          details: { required: effectiveMaxDoubles, received: doubles.length },
        },
      };
    }
  } else if (doubles.length > effectiveMaxDoubles) {
    return {
      ok: false,
      error: {
        code: 'TOO_MANY_DOUBLES',
        message: `At most ${effectiveMaxDoubles} board(s) may be doubled with ${playerCount} players, received ${doubles.length}.`,
        details: { maxDoubles: effectiveMaxDoubles, received: doubles.length },
      },
    };
  }

  return { ok: true, value: { doubles: [...doubles], fold } };
}
