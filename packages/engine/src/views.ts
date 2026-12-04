import { GAME_RULES } from './rules.js';
import type {
  Board,
  BoardId,
  GameStateSnapshot,
  LegalActions,
  MaskedBoard,
  PlayerState,
  PlayerView,
  PublicPlayerInfo,
  SpectatorView,
} from './types.js';

export function maskBoards(boards: readonly Board[], revealMystery: boolean): MaskedBoard[] {
  return boards.map((board) => {
    const hideCards = board.isMystery && !revealMystery;
    return {
      id: board.id,
      cards: hideCards ? board.cards.map(() => '??' as const) : [...board.cards],
      isMystery: board.isMystery,
      cardCount: board.cards.length,
    };
  });
}

export function toPublicPlayerInfo(player: PlayerState): PublicPlayerInfo {
  return {
    id: player.id,
    name: player.name,
    kind: player.kind,
    seatIndex: player.seatIndex,
    chips: player.chips,
    startingChips: player.startingChips,
    eliminated: player.eliminated,
    hasSelectedHands: player.pocketHands.length === 3,
    hasMatchedBoards: player.matches[0] !== null && player.matches[1] !== null && player.matches[2] !== null,
    actions: {
      doubles: [...player.actions.doubles],
      fold: player.actions.fold,
      hasActed: player.actions.hasActed,
    },
    isReady: player.isReady,
    ...(player.metadata ? { metadata: player.metadata } : {}),
  };
}

export function computeLegalActions(state: GameStateSnapshot, player: PlayerState): LegalActions {
  if (player.eliminated) {
    return {
      canAct: false,
      expectedAction: null,
      reason: 'Player has been eliminated.',
    };
  }

  const activePlayers = Object.values(state.players).filter((p) => !p.eliminated);
  const playerCount = activePlayers.length;

  switch (state.phase) {
    case 'LOBBY':
      return { canAct: false, expectedAction: null, reason: 'Game has not started yet.' };

    case 'ENDED':
      return { canAct: false, expectedAction: null, reason: 'Game has ended.' };

    case 'SELECTING': {
      if (player.pocketHands.length === 3) {
        return { canAct: false, expectedAction: null, reason: 'Already selected pocket hands.' };
      }
      return {
        canAct: true,
        expectedAction: 'SELECT_HANDS',
        selecting: {
          availableCards: [...player.hand],
          requiredPocketHands: 3,
          cardsPerPocketHand: 2,
          discardCount: 1,
        },
      };
    }

    case 'MATCHING': {
      if (player.matches[0] !== null) {
        return { canAct: false, expectedAction: null, reason: 'Already matched pocket hands to boards.' };
      }
      return {
        canAct: true,
        expectedAction: 'MATCH_BOARD',
        matching: {
          pocketHands: player.pocketHands.map((h) => [h[0], h[1]]),
          boardIds: [0, 1, 2],
          mustBePermutationOf: [0, 1, 2],
        },
      };
    }

    case 'BETTING': {
      const isYourTurn = state.activePlayerId === player.id && !player.actions.hasActed;
      const mysteryBoards = state.boards.filter((b) => b.isMystery).map((b) => b.id);
      const doublableBoards = state.boards.filter((b) => !b.isMystery).map((b) => b.id);
      const maxDoubles = Math.min(GAME_RULES.MAX_DOUBLES_PER_PLAYER(playerCount), doublableBoards.length);
      const minDoubles = state.nosebleedThisHand ? maxDoubles : 0;
      const canFold = !state.nosebleedThisHand && GAME_RULES.CAN_FOLD(playerCount);
      const foldableBoards: BoardId[] = canFold ? [...doublableBoards] : [];

      return {
        canAct: isYourTurn,
        expectedAction: isYourTurn ? 'BET' : null,
        ...(isYourTurn ? {} : { reason: player.actions.hasActed ? 'Already acted in BETTING.' : 'Waiting for another player.' }),
        betting: {
          isYourTurn,
          doublableBoards,
          minDoubles,
          maxDoubles,
          canFold,
          foldableBoards,
          mysteryBoards,
          isNosebleed: state.nosebleedThisHand,
        },
      };
    }

    case 'PAYOUT': {
      const canConfirm = !player.isReady;
      return {
        canAct: canConfirm,
        expectedAction: canConfirm ? 'NEXT_HAND' : null,
        ...(canConfirm ? {} : { reason: 'Already confirmed NEXT_HAND.' }),
        payout: {
          canConfirmNextHand: canConfirm,
        },
      };
    }
  }
}

export function buildPlayerView(state: GameStateSnapshot, playerId: string): PlayerView | null {
  const player = state.players[playerId];
  if (!player) return null;

  const revealMystery = state.phase === 'PAYOUT' || state.phase === 'ENDED';
  const orderedPlayers = getOrderedPlayers(state).map(toPublicPlayerInfo);

  return {
    gameId: state.id,
    viewerPlayerId: playerId,
    mode: state.mode,
    variant: state.variant,
    phase: state.phase,
    handNumber: state.handNumber,
    maxHands: state.maxHands,
    maxPlayers: state.maxPlayers,
    payoutBase: state.payoutBase,
    nosebleedThisHand: state.nosebleedThisHand,
    scoopPreviousHand: state.scoopPreviousHand,
    dealerId: state.dealerId,
    dealerSeatIndex: state.dealerSeatIndex,
    activePlayerId: state.activePlayerId,
    bettingOrder: [...state.bettingOrder],
    bettingEvents: state.bettingEvents.map((e) => ({ ...e, doubles: [...e.doubles] })),
    boards: maskBoards(state.boards, revealMystery),
    self: {
      id: player.id,
      name: player.name,
      seatIndex: player.seatIndex,
      chips: player.chips,
      startingChips: player.startingChips,
      eliminated: player.eliminated,
      hand: player.pocketHands.length === 3 ? [] : [...player.hand],
      pocketHands: player.pocketHands.map((h) => [h[0], h[1]]),
      discardedCard: player.discardedCard,
      matches: { ...player.matches },
      actions: {
        doubles: [...player.actions.doubles],
        fold: player.actions.fold,
        hasActed: player.actions.hasActed,
      },
      isReady: player.isReady,
    },
    players: orderedPlayers,
    legalActions: computeLegalActions(state, player),
    lastHand: state.lastHand,
    sitAndGo: state.sitAndGo,
  };
}

export function buildSpectatorView(state: GameStateSnapshot): SpectatorView {
  const revealMystery = state.phase === 'PAYOUT' || state.phase === 'ENDED';
  return {
    gameId: state.id,
    mode: state.mode,
    variant: state.variant,
    phase: state.phase,
    handNumber: state.handNumber,
    maxHands: state.maxHands,
    maxPlayers: state.maxPlayers,
    payoutBase: state.payoutBase,
    nosebleedThisHand: state.nosebleedThisHand,
    scoopPreviousHand: state.scoopPreviousHand,
    dealerId: state.dealerId,
    dealerSeatIndex: state.dealerSeatIndex,
    activePlayerId: state.activePlayerId,
    bettingOrder: [...state.bettingOrder],
    bettingEvents: state.bettingEvents.map((e) => ({ ...e, doubles: [...e.doubles] })),
    boards: maskBoards(state.boards, revealMystery),
    players: getOrderedPlayers(state).map(toPublicPlayerInfo),
    lastHand: state.lastHand,
    sitAndGo: state.sitAndGo,
  };
}

function getOrderedPlayers(state: GameStateSnapshot): PlayerState[] {
  return Object.values(state.players).sort((a, b) => a.seatIndex - b.seatIndex || a.id.localeCompare(b.id));
}
