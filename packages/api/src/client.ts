import type { FastifyInstance } from 'fastify';
import type {
  AddPlayerInput,
  CreateGameConfig,
  EngineError,
  GameAction,
  GameStateSnapshot,
  HandRecord,
  LegalActions,
  PlayerState,
  PlayerView,
  SpectatorView,
  StartGameOptions,
} from '@tap-bench/engine';

export interface HttpResponseLike {
  status: number;
  json: () => Promise<unknown>;
}

export type TransportFn = (
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  options?: { headers?: Record<string, string>; body?: unknown },
) => Promise<HttpResponseLike>;

export class ApiClientError extends Error {
  public readonly status: number;
  public readonly error: EngineError;
  public readonly legalActions: LegalActions | null;

  constructor(status: number, error: EngineError, legalActions: LegalActions | null = null) {
    super(`[HTTP ${status}] ${error.code}: ${error.message}`);
    this.name = 'ApiClientError';
    this.status = status;
    this.error = error;
    this.legalActions = legalActions;
  }
}

/** Creates a TransportFn backed directly by Fastify's in-process HTTP injector (zero port binding). */
export function createFastifyInjectTransport(app: FastifyInstance): TransportFn {
  return async (method, url, options) => {
    const res = await app.inject({
      method,
      url,
      headers: {
        ...(options?.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(options?.headers ?? {}),
      },
      payload: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    return {
      status: res.statusCode,
      json: async () => res.json(),
    };
  };
}

/** Creates a TransportFn backed by standard HTTP fetch against a running API server. */
export function createFetchTransport(baseUrl: string): TransportFn {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  return async (method, url, options) => {
    const res = await fetch(`${normalizedBase}${url}`, {
      method,
      headers: {
        ...(options?.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(options?.headers ?? {}),
      },
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    return {
      status: res.status,
      json: async () => res.json(),
    };
  };
}

export class TripleActionApiClient {
  private readonly transport: TransportFn;

  constructor(baseUrlOrTransport: string | TransportFn) {
    this.transport =
      typeof baseUrlOrTransport === 'string'
        ? createFetchTransport(baseUrlOrTransport)
        : baseUrlOrTransport;
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    options?: { headers?: Record<string, string>; body?: unknown },
  ): Promise<T> {
    const res = await this.transport(method, path, options);
    const data = (await res.json()) as Record<string, unknown>;
    if (res.status >= 400) {
      const err = (data.error as EngineError) ?? {
        code: 'INVALID_SCHEMA',
        message: `HTTP error ${res.status}`,
      };
      throw new ApiClientError(res.status, err, (data.legalActions as LegalActions | null) ?? null);
    }
    return data as T;
  }

  async createGame(config: CreateGameConfig = {}): Promise<{
    gameId: string;
    adminToken: string;
    seed: string;
    state: SpectatorView;
  }> {
    return this.request('POST', '/api/v1/games', { body: config });
  }

  async addPlayer(
    gameId: string,
    adminToken: string,
    input: AddPlayerInput,
  ): Promise<{
    playerId: string;
    playerToken: string;
    seatIndex: number;
    player: PlayerState;
  }> {
    return this.request('POST', `/api/v1/games/${gameId}/players`, {
      headers: { 'x-admin-token': adminToken },
      body: input,
    });
  }

  async startGame(
    gameId: string,
    adminToken: string,
    options?: StartGameOptions,
  ): Promise<{ gameId: string; state: SpectatorView }> {
    return this.request('POST', `/api/v1/games/${gameId}/start`, {
      headers: { 'x-admin-token': adminToken },
      body: options ?? {},
    });
  }

  async getSpectatorState(gameId: string): Promise<SpectatorView> {
    const res = await this.request<{ state: SpectatorView }>('GET', `/api/v1/games/${gameId}`);
    return res.state;
  }

  async getAdminState(gameId: string, adminToken: string): Promise<GameStateSnapshot> {
    const res = await this.request<{ state: GameStateSnapshot }>(
      'GET',
      `/api/v1/games/${gameId}/admin-state`,
      { headers: { 'x-admin-token': adminToken } },
    );
    return res.state;
  }

  async getPlayerState(gameId: string, playerId: string, playerToken: string): Promise<PlayerView> {
    const res = await this.request<{ state: PlayerView }>(
      'GET',
      `/api/v1/games/${gameId}/players/${playerId}/state`,
      { headers: { 'x-player-token': playerToken } },
    );
    return res.state;
  }

  async submitAction(
    gameId: string,
    playerId: string,
    playerToken: string,
    action: GameAction | Record<string, unknown>,
  ): Promise<PlayerView> {
    const res = await this.request<{ accepted: true; state: PlayerView }>(
      'POST',
      `/api/v1/games/${gameId}/players/${playerId}/actions`,
      {
        headers: { 'x-player-token': playerToken },
        body: action,
      },
    );
    return res.state;
  }

  async advanceToNextHand(gameId: string, adminToken: string): Promise<SpectatorView> {
    const res = await this.request<{ state: SpectatorView }>(
      'POST',
      `/api/v1/games/${gameId}/next-hand`,
      { headers: { 'x-admin-token': adminToken } },
    );
    return res.state;
  }

  async getHands(gameId: string): Promise<HandRecord[]> {
    const res = await this.request<{ hands: HandRecord[] }>('GET', `/api/v1/games/${gameId}/hands`);
    return res.hands;
  }

  async setThinking(
    gameId: string,
    adminToken: string,
    payload: { playerId: string; thinking: boolean; phase?: string; model?: string; timeoutMs?: number },
  ): Promise<void> {
    await this.request('POST', `/api/v1/games/${gameId}/thinking`, {
      headers: { 'x-admin-token': adminToken },
      body: payload,
    });
  }

  async recordTrace(
    gameId: string,
    adminToken: string,
    trace: Record<string, unknown>,
  ): Promise<void> {
    await this.request('POST', `/api/v1/games/${gameId}/traces`, {
      headers: { 'x-admin-token': adminToken },
      body: trace,
    });
  }

  async deleteGame(gameId: string, adminToken: string): Promise<void> {
    await this.request('DELETE', `/api/v1/games/${gameId}`, {
      headers: { 'x-admin-token': adminToken },
    });
  }
}
