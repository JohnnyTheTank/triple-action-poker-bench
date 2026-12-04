import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HeuristicBot, RandomBot } from '@tap-bench/engine';
import {
  ApiClientError,
  TripleActionApiClient,
  createApiServer,
  createFastifyInjectTransport,
} from '../src/index.js';

describe('Triple Action Poker REST API', () => {
  it('plays a complete 5-player Sit and Go exclusively through the REST API', async () => {
    const app = await createApiServer();
    const client = new TripleActionApiClient(createFastifyInjectTransport(app));

    const created = await client.createGame({
      mode: 'SIT_N_GO',
      variant: 'normal',
      maxPlayers: 5,
      startingChips: 225,
      seed: 'api-sng-e2e',
      autoAdvanceHand: true,
    });

    const seats: Array<{ playerId: string; playerToken: string; bot: HeuristicBot | RandomBot }> = [];
    for (let i = 0; i < 5; i++) {
      const joined = await client.addPlayer(created.gameId, created.adminToken, {
        name: `API-Player-${i + 1}`,
        kind: 'api',
        metadata: { model: i < 2 ? 'heuristic' : 'random' },
      });
      seats.push({
        playerId: joined.playerId,
        playerToken: joined.playerToken,
        bot: i < 2 ? new HeuristicBot(`api-h-${i}`, 40) : new RandomBot(`api-r-${i}`),
      });
    }

    await client.startGame(created.gameId, created.adminToken);

    let guard = 0;
    while (guard < 500) {
      guard += 1;
      const spec = await client.getSpectatorState(created.gameId);
      if (spec.phase === 'ENDED') break;

      for (const seat of seats) {
        const view = await client.getPlayerState(created.gameId, seat.playerId, seat.playerToken);
        if (!view.legalActions.canAct) continue;
        const action = seat.bot.chooseAction(view);
        assert.ok(action);
        await client.submitAction(created.gameId, seat.playerId, seat.playerToken, action);
      }
    }

    const finalSpec = await client.getSpectatorState(created.gameId);
    assert.equal(finalSpec.phase, 'ENDED');
    assert.ok(finalSpec.sitAndGo?.winnerId);
    assert.equal(finalSpec.sitAndGo?.finalStandings.length, 5);

    const hands = await client.getHands(created.gameId);
    assert.equal(hands.length, finalSpec.handNumber);
    assert.ok(hands.length >= 1);

    await app.close();
  });

  it('strictly enforces token isolation, hidden info, and structured 400 action errors', async () => {
    const app = await createApiServer();
    const client = new TripleActionApiClient(createFastifyInjectTransport(app));

    const created = await client.createGame({
      mode: 'SIT_N_GO',
      variant: 'normal',
      maxPlayers: 3,
      seed: 'api-secrecy-test',
    });

    const p1 = await client.addPlayer(created.gameId, created.adminToken, { name: 'Alice' });
    const p2 = await client.addPlayer(created.gameId, created.adminToken, { name: 'Bob' });
    const p3 = await client.addPlayer(created.gameId, created.adminToken, { name: 'Carol' });
    await client.startGame(created.gameId, created.adminToken, { preserveSeatOrder: true, dealerSeatIndex: 0 });

    // Player 1 token CANNOT read Player 2's private state
    await assert.rejects(
      () => client.getPlayerState(created.gameId, p2.playerId, p1.playerToken),
      (err: unknown) => err instanceof ApiClientError && err.status === 403,
    );

    // Player 1 token CANNOT read admin-state
    await assert.rejects(
      () => client.getAdminState(created.gameId, p1.playerToken),
      (err: unknown) => err instanceof ApiClientError && err.status === 403,
    );

    // Invalid SELECT_HANDS returns structured 400 with legalActions
    const v1 = await client.getPlayerState(created.gameId, p1.playerId, p1.playerToken);
    await assert.rejects(
      () =>
        client.submitAction(created.gameId, p1.playerId, p1.playerToken, {
          type: 'SELECT_HANDS',
          hands: [
            [v1.self.hand[0], v1.self.hand[0]],
            [v1.self.hand[1], v1.self.hand[2]],
            [v1.self.hand[3], v1.self.hand[4]],
          ],
        }),
      (err: unknown) =>
        err instanceof ApiClientError &&
        err.status === 400 &&
        err.error.code === 'INVALID_CARD_SELECTION' &&
        err.legalActions?.expectedAction === 'SELECT_HANDS',
    );

    // Spectator state has NO private cards leaked
    const spec = await client.getSpectatorState(created.gameId);
    assert.equal('hand' in spec.players[0], false);
    assert.equal(spec.boards[1].isMystery, true);

    await app.close();
  });

  it('auto-steps built-in bots and supports instant demo-sng creation', async () => {
    const app = await createApiServer();
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/games/demo-sng',
      payload: { variant: 'normal', seed: 'demo-seed-1' },
    });
    assert.equal(res.statusCode, 201);
    const body = res.json() as {
      gameId: string;
      handsPlayed: number;
      standings: Array<{ placement: number; name: string }>;
      hands: unknown[];
    };
    assert.ok(body.gameId);
    assert.ok(body.handsPlayed >= 1);
    assert.equal(body.standings.length, 5);
    assert.equal(body.hands.length, body.handsPlayed);

    // Verify OpenAPI spec endpoint responds cleanly
    const openApiRes = await app.inject({ method: 'GET', url: '/docs/json' });
    assert.equal(openApiRes.statusCode, 200);

    await app.close();
  });
});
