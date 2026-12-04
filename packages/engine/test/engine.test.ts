import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  GameEngine,
  HandEvaluator,
  HandType,
  HeuristicBot,
  RandomBot,
  buildDefaultSitAndGoSettings,
  getSitAndGoEffectivePayoutBase,
  getSitAndGoPayoutBase,
} from '../src/index.js';
import type { BoardId, CardCode, GameStateSnapshot } from '../src/index.js';

function playHandWithBots(
  engine: GameEngine,
  bots: Record<string, RandomBot | HeuristicBot>,
  advanceAfterPayout = true,
) {
  let guard = 0;
  const startHandNum = engine.getSnapshot().handNumber;
  while (engine.getPhase() !== 'ENDED' && guard < 200) {
    guard += 1;
    const snap = engine.getSnapshot();
    if (snap.handNumber > startHandNum && snap.phase === 'SELECTING') {
      break;
    }
    if (snap.phase === 'PAYOUT') {
      if (advanceAfterPayout) {
        const res = engine.advanceToNextHand();
        assert.equal(res.ok, true);
      }
      break;
    }

    let acted = false;
    for (const pid of Object.keys(snap.players)) {
      const view = engine.getPlayerView(pid);
      if (!view || !view.legalActions.canAct) continue;
      const action = bots[pid].chooseAction(view);
      assert.ok(action, `Bot ${pid} failed to choose an action in phase ${view.phase}`);
      const res = engine.submitAction(pid, action);
      assert.equal(res.ok, true, `Bot action rejected: ${!res.ok ? res.error.message : ''}`);
      acted = true;
    }
    assert.equal(acted, true, `No player acted in phase ${snap.phase}`);
  }
}

describe('HandEvaluator', () => {
  it('ranks standard poker hands accurately including Ace-low wheel', () => {
    const royal = HandEvaluator.evaluate(['AS', 'KS'], ['QS', 'JS', 'TS', '2D', '3C']);
    assert.equal(royal.type, HandType.RoyalFlush);

    const sf = HandEvaluator.evaluate(['9H', '8H'], ['7H', '6H', '5H', 'AD', 'KC']);
    assert.equal(sf.type, HandType.StraightFlush);

    const quads = HandEvaluator.evaluate(['AC', 'AD'], ['AH', 'AS', '2C', '3D', '4H']);
    assert.equal(quads.type, HandType.FourOfAKind);

    const fullHouse = HandEvaluator.evaluate(['KC', 'KD'], ['KH', '9S', '9C', '2D', '3H']);
    assert.equal(fullHouse.type, HandType.FullHouse);

    const wheel = HandEvaluator.evaluate(['AS', '2D'], ['3C', '4H', '5S', 'KD', 'QC']);
    assert.equal(wheel.type, HandType.Straight);
    assert.match(wheel.name, /5-high/);

    assert.ok(royal.score > sf.score);
    assert.ok(sf.score > quads.score);
    assert.ok(quads.score > fullHouse.score);
    assert.ok(fullHouse.score > wheel.score);
  });

  it('canonicalizes board-plays ties', () => {
    const board: CardCode[] = ['AS', 'KS', 'QS', 'JS', 'TS'];
    const p1 = HandEvaluator.evaluate(['2C', '3D'], board);
    const p2 = HandEvaluator.evaluate(['4H', '5D'], board);
    assert.equal(p1.score, p2.score);
    assert.deepEqual(p1.bestCards.sort(), [...board].sort());
  });
});

describe('Sit and Go payout base escalation', () => {
  it('matches exact triple_action_poker formula', () => {
    const settings = buildDefaultSitAndGoSettings('normal', 5);
    // Hands 1..15: 1, 2,3,4,5, 7,9,11,13,15, 18,21,24,27,30
    const expected = [1, 2, 3, 4, 5, 7, 9, 11, 13, 15, 18, 21, 24, 27, 30];
    expected.forEach((val, idx) => {
      assert.equal(getSitAndGoPayoutBase(settings, idx + 1), val, `hand ${idx + 1}`);
    });

    // Stacking 3-player (x2 -> +1/hand) and HU (x3 -> +2/hand) bonuses
    const effective = getSitAndGoEffectivePayoutBase(settings, 8, {
      fourPlayerStartHandNumber: 3, // mult=1 -> +0
      threePlayerStartHandNumber: 5, // mult=2 -> (8-5+1)*1 = +4
      headsUpStartHandNumber: 7, // mult=3 -> (8-7+1)*2 = +4
    });
    assert.equal(effective, 11 + 4 + 4);
  });
});

describe('GameEngine validation, secrecy, and rules parity', () => {
  it('enforces Sit and Go Hand 1 Mystery Board, hides mystery cards, and rejects illegal doubles/folds', () => {
    const engine = new GameEngine({
      mode: 'SIT_N_GO',
      variant: 'normal',
      maxPlayers: 3,
      startingChips: 225,
      seed: 'mystery-test-seed',
    });

    const p1 = engine.addPlayer({ id: 'p1', name: 'Alice' });
    const p2 = engine.addPlayer({ id: 'p2', name: 'Bob' });
    const p3 = engine.addPlayer({ id: 'p3', name: 'Carol' });
    assert.equal(p1.ok && p2.ok && p3.ok, true);

    const startRes = engine.startGame({ preserveSeatOrder: true, dealerSeatIndex: 0 });
    assert.equal(startRes.ok, true);

    // SELECTING: verify invalid card selection rejected
    const v1 = engine.getPlayerView('p1')!;
    assert.equal(v1.phase, 'SELECTING');
    assert.equal(v1.boards[1].isMystery, true);
    const badSelect = engine.submitAction('p1', {
      type: 'SELECT_HANDS',
      hands: [
        [v1.self.hand[0], v1.self.hand[0]], // duplicate card
        [v1.self.hand[1], v1.self.hand[2]],
        [v1.self.hand[3], v1.self.hand[4]],
      ],
    });
    assert.equal(badSelect.ok, false);
    if (!badSelect.ok) assert.equal(badSelect.error.code, 'INVALID_CARD_SELECTION');

    // Valid selections for all 3 players
    for (const pid of ['p1', 'p2', 'p3']) {
      const pv = engine.getPlayerView(pid)!;
      const cards = pv.self.hand;
      const r = engine.submitAction(pid, {
        type: 'SELECT_HANDS',
        hands: [
          [cards[0], cards[1]],
          [cards[2], cards[3]],
          [cards[4], cards[5]],
        ],
      });
      assert.equal(r.ok, true);
    }

    // MATCHING: mystery board cards MUST be masked as '??'
    const matchView = engine.getPlayerView('p1')!;
    assert.equal(matchView.phase, 'MATCHING');
    assert.equal(matchView.boards[0].cards.length, 2);
    assert.deepEqual(matchView.boards[1].cards, ['??', '??', '??']);
    assert.equal(matchView.boards[2].cards.length, 4);

    // Spectator also sees masked mystery board
    const specView = engine.getSpectatorView();
    assert.deepEqual(specView.boards[1].cards, ['??', '??', '??']);

    // Invalid match permutation rejected
    const badMatch = engine.submitAction('p1', {
      type: 'MATCH_BOARD',
      matches: { 0: 0, 1: 0, 2: 2 },
    });
    assert.equal(badMatch.ok, false);
    if (!badMatch.ok) assert.equal(badMatch.error.code, 'INVALID_MATCH_PERMUTATION');

    for (const pid of ['p1', 'p2', 'p3']) {
      const r = engine.submitAction(pid, {
        type: 'MATCH_BOARD',
        matches: { 0: 0, 1: 1, 2: 2 },
      });
      assert.equal(r.ok, true);
    }

    // BETTING: player after dealer (seat 0 -> seat 1 = p2) acts first
    const betViewP1 = engine.getPlayerView('p1')!;
    assert.equal(betViewP1.phase, 'BETTING');
    assert.equal(betViewP1.activePlayerId, 'p2');
    assert.equal(betViewP1.legalActions.canAct, false);

    // Out-of-turn action rejected
    const oot = engine.submitAction('p1', { type: 'BET', doubles: [], fold: null });
    assert.equal(oot.ok, false);
    if (!oot.ok) assert.equal(oot.error.code, 'NOT_YOUR_TURN');

    // Doubling Mystery Board (board 1) rejected
    const doubleMystery = engine.submitAction('p2', { type: 'BET', doubles: [1], fold: null });
    assert.equal(doubleMystery.ok, false);
    if (!doubleMystery.ok) assert.equal(doubleMystery.error.code, 'CANNOT_DOUBLE_MYSTERY_BOARD');

    // Folding Mystery Board (board 1) rejected
    const foldMystery = engine.submitAction('p2', { type: 'BET', doubles: [], fold: 1 });
    assert.equal(foldMystery.ok, false);
    if (!foldMystery.ok) assert.equal(foldMystery.error.code, 'CANNOT_FOLD_MYSTERY_BOARD');

    // Double + fold same board rejected
    const doubleAndFold = engine.submitAction('p2', { type: 'BET', doubles: [0], fold: 0 });
    assert.equal(doubleAndFold.ok, false);
    if (!doubleAndFold.ok) assert.equal(doubleAndFold.error.code, 'CANNOT_DOUBLE_AND_FOLD_SAME_BOARD');

    // Valid bets from p2 -> p3 -> p1
    assert.equal(engine.submitAction('p2', { type: 'BET', doubles: [0], fold: 2 }).ok, true);
    assert.equal(engine.submitAction('p3', { type: 'BET', doubles: [0, 2], fold: null }).ok, true);
    assert.equal(engine.submitAction('p1', { type: 'BET', doubles: [], fold: null }).ok, true);

    // Hand resolved -> PAYOUT, mystery board revealed, zero-sum chips
    const after = engine.getSnapshot();
    assert.equal(after.phase, 'PAYOUT');
    assert.equal(after.handNumber, 1);
    assert.equal(after.lastHand?.mysteryBoardIndex, 1);
    assert.equal(after.boards[1].cards.length, 5);
    assert.equal(after.boards[1].isMystery, false);

    // Verify board 1 used x4 mystery multiplier
    const b1Breakdown = after.lastHand!.boardResults[1].payoutBreakdown;
    for (const pid of ['p1', 'p2', 'p3']) {
      assert.equal(b1Breakdown[pid].mysteryMultiplier, 4);
    }

    // Verify zero-sum chips
    const totalChips = Object.values(after.players).reduce((sum, p) => sum + p.chips, 0);
    assert.equal(totalChips, 225 * 3);
  });

  it('enforces Nosebleed and Heads-Up rules strictly', () => {
    const engine = new GameEngine({
      mode: 'CASH',
      variant: 'nosebleed',
      maxPlayers: 2,
      startingChips: 500,
      maxHands: 5,
      seed: 'nosebleed-hu',
    });
    engine.addPlayer({ id: 'a', name: 'A' });
    engine.addPlayer({ id: 'b', name: 'B' });
    engine.startGame({ preserveSeatOrder: true, dealerSeatIndex: 0 });

    for (const pid of ['a', 'b']) {
      const h = engine.getPlayerView(pid)!.self.hand;
      assert.equal(
        engine.submitAction(pid, {
          type: 'SELECT_HANDS',
          hands: [
            [h[0], h[1]],
            [h[2], h[3]],
            [h[4], h[5]],
          ],
        }).ok,
        true,
      );
    }
    for (const pid of ['a', 'b']) {
      assert.equal(
        engine.submitAction(pid, { type: 'MATCH_BOARD', matches: { 0: 0, 1: 1, 2: 2 } }).ok,
        true,
      );
    }

    // Active is 'b' (left of dealer 'a')
    const foldAttempt = engine.submitAction('b', { type: 'BET', doubles: [0, 1], fold: 2 });
    assert.equal(foldAttempt.ok, false);
    if (!foldAttempt.ok) assert.equal(foldAttempt.error.code, 'FOLD_NOT_ALLOWED_NOSEBLEED');

    const tooFewDoubles = engine.submitAction('b', { type: 'BET', doubles: [0], fold: null });
    assert.equal(tooFewDoubles.ok, false);
    if (!tooFewDoubles.ok) assert.equal(tooFewDoubles.error.code, 'EXACT_DOUBLES_REQUIRED_NOSEBLEED');

    assert.equal(engine.submitAction('b', { type: 'BET', doubles: [0, 2], fold: null }).ok, true);
    assert.equal(engine.submitAction('a', { type: 'BET', doubles: [0, 1], fold: null }).ok, true);
    assert.equal(engine.getPhase(), 'PAYOUT');
  });

  it('is 100% deterministic with identical seeds and actions', () => {
    const runGame = (): GameStateSnapshot => {
      const engine = new GameEngine({
        mode: 'SIT_N_GO',
        variant: 'normal',
        maxPlayers: 5,
        seed: 'deterministic-sng-42',
      });
      const bots: Record<string, RandomBot | HeuristicBot> = {};
      for (let i = 0; i < 5; i++) {
        const pid = `p${i}`;
        engine.addPlayer({ id: pid, name: `Bot-${i}` });
        bots[pid] = i % 2 === 0 ? new HeuristicBot(`bot-${i}`, 60) : new RandomBot(`bot-${i}`);
      }
      engine.startGame();
      while (engine.getPhase() !== 'ENDED') {
        playHandWithBots(engine, bots);
      }
      return engine.getSnapshot();
    };

    const s1 = runGame();
    const s2 = runGame();
    assert.equal(s1.handNumber, s2.handNumber);
    assert.equal(s1.sitAndGo?.winnerId, s2.sitAndGo?.winnerId);
    assert.deepEqual(
      s1.sitAndGo?.finalStandings.map((x) => ({ id: x.playerId, place: x.placement, chips: x.endingChips })),
      s2.sitAndGo?.finalStandings.map((x) => ({ id: x.playerId, place: x.placement, chips: x.endingChips })),
    );
  });

  it('maintains strict zero-sum chip conservation across 15 full 5-player Sit and Go tournaments (normal & nosebleed)', () => {
    for (let t = 0; t < 15; t++) {
      const variant = t % 2 === 0 ? 'normal' : 'nosebleed';
      const engine = new GameEngine({
        mode: 'SIT_N_GO',
        variant,
        maxPlayers: 5,
        startingChips: 225,
        seed: `fuzz-sng-${t}`,
      });
      const bots: Record<string, RandomBot | HeuristicBot> = {};
      for (let i = 0; i < 5; i++) {
        const pid = `p${i}`;
        engine.addPlayer({ id: pid, name: `Player-${i}` });
        bots[pid] = i < 2 ? new HeuristicBot(`h-${t}-${i}`, 40) : new RandomBot(`r-${t}-${i}`);
      }
      engine.startGame();

      while (engine.getPhase() !== 'ENDED') {
        playHandWithBots(engine, bots);
        const snap = engine.getSnapshot();
        const totalChips = Object.values(snap.players).reduce((sum, p) => sum + p.chips, 0);
        assert.equal(totalChips, 225 * 5, `Chip conservation violated on tournament ${t} hand ${snap.handNumber}`);
      }

      const finalSnap = engine.getSnapshot();
      assert.ok(finalSnap.sitAndGo?.winnerId, `Tournament ${t} finished without a winner`);
      assert.equal(finalSnap.sitAndGo?.finalStandings.length, 5);
      const placements = finalSnap.sitAndGo!.finalStandings.map((s) => s.placement);
      assert.deepEqual(placements, [1, 2, 3, 4, 5]);
    }
  });

  it('supports board-wide doubles and fold liability accurately', () => {
    // Run 30 3-player cash hands and verify payout arithmetic invariant on every board
    const engine = new GameEngine({
      mode: 'CASH',
      variant: 'normal',
      maxPlayers: 3,
      startingChips: 500,
      maxHands: 30,
      seed: 'payout-audit-3p',
      autoAdvanceHand: true,
    });
    const bots: Record<string, RandomBot | HeuristicBot> = {
      p0: new HeuristicBot('hb-0', 50),
      p1: new RandomBot('rb-1'),
      p2: new RandomBot('rb-2'),
    };
    engine.addPlayer({ id: 'p0', name: 'H0' });
    engine.addPlayer({ id: 'p1', name: 'R1' });
    engine.addPlayer({ id: 'p2', name: 'R2' });
    engine.startGame();

    while (engine.getPhase() !== 'ENDED') {
      playHandWithBots(engine, bots, false);
    }

    assert.equal(engine.getHandHistory().length, 30);
    for (const hand of engine.getHandHistory()) {
      // Net payouts across all players must sum to 0
      const handSum = Object.values(hand.netPayouts).reduce((a, b) => a + b, 0);
      assert.equal(handSum, 0, `Hand ${hand.handNumber} net payouts non-zero: ${handSum}`);

      for (const br of hand.boardResults) {
        const boardSum = Object.values(br.payout).reduce((a, b) => a + b, 0);
        assert.equal(boardSum, 0, `Hand ${hand.handNumber} board ${br.boardId} payout non-zero: ${boardSum}`);
        // Folded players can never be listed as winners
        for (const wid of br.winners) {
          assert.notEqual(hand.players[wid].actions.fold, br.boardId as BoardId);
        }
      }
    }
  });
});
