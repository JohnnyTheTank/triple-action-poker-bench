import type {
  GlobalLeaderboardData,
  HandRecord,
  LiveGameDetail,
  LiveGameSummary,
  ReplayGameData,
  RunListEntry,
  RunSummary,
} from './types';

export async function fetchHealth(): Promise<{ status: string; activeGames: number }> {
  const res = await fetch('/health');
  if (!res.ok) throw new Error('API unreachable');
  return res.json();
}

export async function fetchLiveGames(): Promise<LiveGameSummary[]> {
  const res = await fetch('/api/v1/games');
  if (!res.ok) throw new Error('Failed to load live games');
  const data = (await res.json()) as { games: LiveGameSummary[] };
  return data.games;
}

export async function fetchLiveGameDetail(gameId: string): Promise<LiveGameDetail> {
  const res = await fetch(`/api/v1/games/${encodeURIComponent(gameId)}/live`);
  if (!res.ok) throw new Error(`Failed to load live game "${gameId}"`);
  return res.json();
}

export async function fetchGlobalLeaderboard(filters?: {
  includeMock?: boolean;
  mode?: string;
  variant?: string;
  harness?: string;
}): Promise<GlobalLeaderboardData> {
  const params = new URLSearchParams();
  if (filters?.includeMock) params.set('includeMock', 'true');
  if (filters?.mode && filters.mode !== 'ALL') params.set('mode', filters.mode);
  if (filters?.variant && filters.variant !== 'ALL') params.set('variant', filters.variant);
  if (filters?.harness && filters.harness !== 'ALL') params.set('harness', filters.harness);
  const qs = params.toString();
  const res = await fetch(`/api/v1/leaderboard${qs ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error('Failed to load global leaderboard');
  return res.json();
}

export async function fetchRuns(): Promise<RunListEntry[]> {
  const res = await fetch('/api/v1/runs');
  if (!res.ok) throw new Error('Failed to load benchmark runs');
  const data = (await res.json()) as { runs: RunListEntry[] };
  return data.runs;
}

export async function fetchRunSummary(runId: string): Promise<RunSummary> {
  const res = await fetch(`/api/v1/runs/${encodeURIComponent(runId)}`);
  if (!res.ok) throw new Error(`Failed to load run "${runId}"`);
  const data = (await res.json()) as { run: RunSummary };
  return data.run;
}

export async function deleteRun(runId: string): Promise<void> {
  const res = await fetch(`/api/v1/runs/${encodeURIComponent(runId)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`Failed to delete run "${runId}"`);
}

export async function fetchRunGame(runId: string, gameIndex: number): Promise<ReplayGameData> {
  const res = await fetch(`/api/v1/runs/${encodeURIComponent(runId)}/games/${gameIndex}`);
  if (!res.ok) throw new Error(`Failed to load game #${gameIndex}`);
  const data = (await res.json()) as {
    game: {
      gameId: string;
      gameIndex: number;
      seed: string;
      seatRotation: number;
      mode: string;
      variant: string;
      handsPlayed: number;
      players: ReplayGameData['players'];
      hands: HandRecord[];
      traces: ReplayGameData['traces'];
    };
  };
  const g = data.game;
  return {
    title: `Game #${g.gameIndex + 1} (Rotation ${g.seatRotation})`,
    gameId: g.gameId,
    seed: g.seed,
    mode: g.mode,
    variant: g.variant,
    handsPlayed: g.handsPlayed,
    players: g.players,
    hands: g.hands,
    traces: g.traces ?? [],
  };
}

export async function launchDemoSng(variant: 'normal' | 'nosebleed' = 'normal'): Promise<ReplayGameData> {
  const res = await fetch('/api/v1/games/demo-sng', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ variant }),
  });
  if (!res.ok) throw new Error('Failed to launch demo Sit & Go');
  const data = (await res.json()) as {
    gameId: string;
    seed: string;
    variant: string;
    handsPlayed: number;
    standings: Array<{
      playerId: string;
      name: string;
      placement: number;
      endingChips: number;
      points: number;
    }>;
    hands: HandRecord[];
  };

  return {
    title: `Live Demo 5P Sit'n'Go (${data.variant.toUpperCase()})`,
    gameId: data.gameId,
    seed: data.seed,
    mode: 'SIT_N_GO',
    variant: data.variant,
    handsPlayed: data.handsPlayed,
    players: data.standings.map((s, idx) => ({
      playerId: s.playerId,
      name: s.name,
      model: s.name.startsWith('Heuristic') ? 'heuristic_bot' : 'random_bot',
      seatIndex: idx,
      placement: s.placement,
      endingChips: s.endingChips,
      netChips: s.endingChips - 225,
      sngPoints: s.points,
    })),
    hands: data.hands,
    traces: [],
  };
}

export async function launchDemoCash(
  variant: 'normal' | 'nosebleed' = 'normal',
  hands = 10,
): Promise<ReplayGameData> {
  const res = await fetch('/api/v1/games/demo-cash', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ variant, hands }),
  });
  if (!res.ok) throw new Error('Failed to launch demo Cash game');
  const data = (await res.json()) as {
    gameId: string;
    seed: string;
    variant: string;
    handsPlayed: number;
    standings: Array<{
      playerId: string;
      name: string;
      placement: number;
      endingChips: number;
      netChips: number;
    }>;
    hands: HandRecord[];
  };

  return {
    title: `Live Demo 5P Cash (${data.handsPlayed} Hände, ${data.variant.toUpperCase()})`,
    gameId: data.gameId,
    seed: data.seed,
    mode: 'CASH',
    variant: data.variant,
    handsPlayed: data.handsPlayed,
    players: data.standings.map((s, idx) => ({
      playerId: s.playerId,
      name: s.name,
      model: s.name.startsWith('Heuristic') ? 'heuristic_bot' : 'random_bot',
      seatIndex: idx,
      placement: s.placement,
      endingChips: s.endingChips,
      netChips: s.netChips,
      sngPoints: 0,
    })),
    hands: data.hands,
    traces: [],
  };
}
