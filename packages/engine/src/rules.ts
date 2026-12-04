import { HandType } from './handEvaluator.js';
import type {
  BoardId,
  PocketHand,
  SitAndGoSettings,
  SitAndGoSettingsInput,
  SitAndGoState,
  TableVariant,
} from './types.js';

export const GAME_CONFIG = {
  HAND_SIZE: 7,
  POCKET_HANDS_COUNT: 3,
  BOARD_COUNT: 3,
  BOARD_INITIAL_SIZE: {
    0: 2,
    1: 3,
    2: 4,
  } as Record<BoardId, number>,
  BOARD_FINAL_SIZE: 5,
  MIN_PLAYERS: 2,
  MAX_PLAYERS: 5,
  DEFAULT_CASH_STARTING_CHIPS: 500,
  DEFAULT_SNG_STARTING_STACK: 225,
  SNG_DEFAULT_SEAT_TARGET: 5,
  SNG_DEFAULT_FOUR_PLAYER_MULTIPLIER: 1,
  SNG_DEFAULT_THREE_PLAYER_MULTIPLIER: 2,
  SNG_DEFAULT_HEADS_UP_MULTIPLIER: 3,
} as const;

export const GAME_RULES = {
  MAX_DOUBLES_PER_PLAYER: (playerCount: number): number => (playerCount >= 4 ? 1 : 2),
  MYSTERY_BOARD_MULTIPLIER: 4,
  NOSEBLEED_MYSTERY_BOARD_MULTIPLIER: 8,
  CAN_FOLD: (playerCount: number): boolean => playerCount >= 3,
} as const;

export const PAYOUTS: Record<HandType, number> = {
  [HandType.HighCard]: 1,
  [HandType.Pair]: 1,
  [HandType.TwoPair]: 1,
  [HandType.ThreeOfAKind]: 1,
  [HandType.Straight]: 2,
  [HandType.Flush]: 3,
  [HandType.FullHouse]: 4,
  [HandType.FourOfAKind]: 5,
  [HandType.StraightFlush]: 7,
  [HandType.RoyalFlush]: 8,
};

export function getBasePayout(handType: HandType): number {
  return PAYOUTS[handType] ?? 1;
}

export function is72Pocket(pocket: PocketHand): boolean {
  const r0 = pocket[0][0];
  const r1 = pocket[1][0];
  return (r0 === '7' && r1 === '2') || (r0 === '2' && r1 === '7');
}

export function getMysteryBoardMultiplier(isNosebleed: boolean): number {
  return isNosebleed
    ? GAME_RULES.NOSEBLEED_MYSTERY_BOARD_MULTIPLIER
    : GAME_RULES.MYSTERY_BOARD_MULTIPLIER;
}

export function buildDefaultSitAndGoSettings(
  tableVariant: TableVariant = 'normal',
  seatTarget: number = GAME_CONFIG.SNG_DEFAULT_SEAT_TARGET,
): SitAndGoSettings {
  return {
    seatTarget,
    tableVariant,
    startingStack: GAME_CONFIG.DEFAULT_SNG_STARTING_STACK,
    baseUnit: {
      kind: 'linear',
      initialValue: 1,
      incrementPerHand: 1,
      fourPlayerMultiplier: GAME_CONFIG.SNG_DEFAULT_FOUR_PLAYER_MULTIPLIER,
      threePlayerMultiplier: GAME_CONFIG.SNG_DEFAULT_THREE_PLAYER_MULTIPLIER,
      headsUpMultiplier: GAME_CONFIG.SNG_DEFAULT_HEADS_UP_MULTIPLIER,
    },
  };
}

export function normalizeSitAndGoSettings(
  input?: SitAndGoSettingsInput | null,
  tableVariant?: TableVariant,
  maxPlayers?: number,
): SitAndGoSettings {
  const resolvedVariant = tableVariant ?? input?.tableVariant ?? 'normal';
  const resolvedSeatTarget = input?.seatTarget ?? maxPlayers ?? GAME_CONFIG.SNG_DEFAULT_SEAT_TARGET;
  const defaults = buildDefaultSitAndGoSettings(resolvedVariant, resolvedSeatTarget);
  return {
    seatTarget: Math.min(GAME_CONFIG.MAX_PLAYERS, Math.max(GAME_CONFIG.MIN_PLAYERS, resolvedSeatTarget)),
    tableVariant: resolvedVariant,
    startingStack: input?.startingStack ?? defaults.startingStack,
    baseUnit: {
      kind: 'linear',
      initialValue: input?.baseUnit?.initialValue ?? defaults.baseUnit.initialValue,
      incrementPerHand: input?.baseUnit?.incrementPerHand ?? defaults.baseUnit.incrementPerHand,
      fourPlayerMultiplier: input?.baseUnit?.fourPlayerMultiplier ?? defaults.baseUnit.fourPlayerMultiplier,
      threePlayerMultiplier: input?.baseUnit?.threePlayerMultiplier ?? defaults.baseUnit.threePlayerMultiplier,
      headsUpMultiplier: input?.baseUnit?.headsUpMultiplier ?? defaults.baseUnit.headsUpMultiplier,
    },
  };
}

export function createInitialSitAndGoState(settings: SitAndGoSettings): SitAndGoState {
  return {
    settings,
    entrants: [],
    bustOrder: [],
    winnerId: null,
    fourPlayerStartHandNumber: null,
    threePlayerStartHandNumber: null,
    headsUpStartHandNumber: null,
    completedAt: null,
    finalStandings: [],
  };
}

export function getSitAndGoPayoutBase(settings: SitAndGoSettings, handNumber: number): number {
  const normalizedHandNumber = Math.max(1, Math.trunc(handNumber));
  let payoutBase = settings.baseUnit.initialValue;
  for (let currentHand = 2; currentHand <= normalizedHandNumber; currentHand += 1) {
    payoutBase += (Math.floor((currentHand - 1) / 5) + 1) * settings.baseUnit.incrementPerHand;
  }
  return payoutBase;
}

export interface AccelerationThresholds {
  fourPlayerStartHandNumber?: number | null;
  threePlayerStartHandNumber?: number | null;
  headsUpStartHandNumber?: number | null;
}

function computeThresholdBonus(
  multiplier: number,
  startHandNumber: number | null | undefined,
  currentHand: number,
  incrementPerHand: number,
): number {
  if (startHandNumber == null || !Number.isFinite(startHandNumber)) return 0;
  const normalizedStart = Math.max(1, Math.trunc(startHandNumber));
  const handsAtThreshold = Math.max(0, currentHand - normalizedStart) + 1;
  return Math.max(0, multiplier - 1) * handsAtThreshold * incrementPerHand;
}

export function getSitAndGoEffectivePayoutBase(
  settings: SitAndGoSettings,
  handNumber: number,
  thresholds?: AccelerationThresholds | null,
): number {
  const normalizedHandNumber = Math.max(1, Math.trunc(handNumber));
  const basePayout = getSitAndGoPayoutBase(settings, normalizedHandNumber);
  const { incrementPerHand, fourPlayerMultiplier, threePlayerMultiplier, headsUpMultiplier } = settings.baseUnit;
  const bonus =
    computeThresholdBonus(fourPlayerMultiplier, thresholds?.fourPlayerStartHandNumber, normalizedHandNumber, incrementPerHand) +
    computeThresholdBonus(threePlayerMultiplier, thresholds?.threePlayerStartHandNumber, normalizedHandNumber, incrementPerHand) +
    computeThresholdBonus(headsUpMultiplier, thresholds?.headsUpStartHandNumber, normalizedHandNumber, incrementPerHand);
  return basePayout + bonus;
}

export const SNG_POINTS_FIRST_PLACE = 4;
export const SNG_POINTS_SECOND_PLACE = 2;
export const SNG_POINTS_DEFAULT = 1;

export function getSngPlacementPoints(placement: number, isWinner: boolean): number {
  if (placement === 1 || isWinner) return SNG_POINTS_FIRST_PLACE;
  if (placement === 2) return SNG_POINTS_SECOND_PLACE;
  return SNG_POINTS_DEFAULT;
}
