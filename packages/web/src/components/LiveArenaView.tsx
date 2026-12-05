import React, { useEffect, useMemo, useState } from 'react';
import {
  Brain,
  CheckCircle2,
  Crown,
  Eye,
  EyeOff,
  Flame,
  Loader2,
  Play,
  Radio,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { fetchLiveGameDetail } from '../api';
import type {
  BoardId,
  BroadcastCardsPayload,
  DecisionTrace,
  HandRecord,
  LiveGameDetail,
  LiveGameSummary,
  LiveSpectatorState,
  ReplayGameData,
  ThinkingEntry,
} from '../types';
import { ChipChart } from './ChipChart';
import { HarnessBadge } from './HarnessBadge';
import { PlayingCard } from './PlayingCard';

interface LiveArenaViewProps {
  liveGames: LiveGameSummary[];
  onInspectAsReplay: (data: ReplayGameData) => void;
}

export const LiveArenaView: React.FC<LiveArenaViewProps> = ({
  liveGames,
  onInspectAsReplay,
}) => {
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [detail, setDetail] = useState<LiveGameDetail | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [tvCamEnabled, setTvCamEnabled] = useState(true);
  const [sideTab, setSideTab] = useState<'traces' | 'chart'>('traces');
  const [nowMs, setNowMs] = useState(() => Date.now());

  // Live 250ms ticker so "Thinking... 4.2s" updates smoothly
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);

  // Auto-select the newest active (non-ENDED) game if none selected
  useEffect(() => {
    if (liveGames.length === 0) return;
    if (!selectedGameId || !liveGames.some((g) => g.gameId === selectedGameId)) {
      const running = liveGames.find((g) => g.phase !== 'ENDED') ?? liveGames[0];
      setSelectedGameId(running.gameId);
    }
  }, [liveGames, selectedGameId]);

  // Initial load + real-time SSE subscription for the selected live game
  useEffect(() => {
    if (!selectedGameId) {
      setDetail(null);
      return;
    }

    let cancelled = false;
    void fetchLiveGameDetail(selectedGameId)
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => {});

    const es = new EventSource(`/api/v1/games/${encodeURIComponent(selectedGameId)}/events`);
    es.onopen = () => setSseConnected(true);
    es.onerror = () => setSseConnected(false);

    es.addEventListener('live_state', (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as {
          gameId: string;
          metadata: Record<string, unknown>;
          state: LiveSpectatorState;
          broadcastCards: BroadcastCardsPayload | null;
          thinking: ThinkingEntry[];
          handsCount: number;
          latestHand: HandRecord | null;
        };
        setDetail((prev) => {
          const prevHands = prev?.hands ?? [];
          let nextHands = prevHands;
          if (
            payload.latestHand &&
            !prevHands.some((h) => h.handNumber === payload.latestHand!.handNumber)
          ) {
            nextHands = [...prevHands, payload.latestHand];
          }
          return {
            gameId: payload.gameId,
            metadata: payload.metadata,
            state: payload.state,
            broadcastCards: payload.broadcastCards,
            thinking: payload.thinking,
            handsCount: payload.handsCount,
            latestHand: payload.latestHand,
            hands: nextHands,
            traces: prev?.traces ?? [],
          };
        });
      } catch {
        // Ignore malformed SSE packet
      }
    });

    es.addEventListener('thinking', (ev) => {
      try {
        const thinking = JSON.parse((ev as MessageEvent).data) as ThinkingEntry[];
        setDetail((prev) => (prev ? { ...prev, thinking } : prev));
      } catch {
        // Ignore
      }
    });

    es.addEventListener('trace', (ev) => {
      try {
        const trace = JSON.parse((ev as MessageEvent).data) as DecisionTrace;
        setDetail((prev) => (prev ? { ...prev, traces: [...prev.traces, trace] } : prev));
      } catch {
        // Ignore
      }
    });

    return () => {
      cancelled = true;
      setSseConnected(false);
      es.close();
    };
  }, [selectedGameId]);

  const thinkingByPlayerId = useMemo(() => {
    const map = new Map<string, ThinkingEntry>();
    for (const t of detail?.thinking ?? []) {
      map.set(t.playerId, t);
    }
    return map;
  }, [detail?.thinking]);

  if (liveGames.length === 0) {
    return (
      <div className="mx-auto max-w-3xl py-16 text-center space-y-5">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
          <Radio className="h-8 w-8" />
        </div>
        <div className="space-y-2">
          <h2 className="text-2xl font-bold text-white">Warte auf laufenden Benchmark-Tisch…</h2>
          <p className="text-sm text-slate-400 max-w-xl mx-auto">
            Sobald du im Terminal einen Benchmark startest, erkennt der Runner diesen API-Server
            automatisch und der Tisch erscheint hier innerhalb von 2 Sekunden live mit allen Zügen,
            Thinking-Indikatoren und LLM-Reasoning-Traces:
          </p>
        </div>
        <div className="mx-auto max-w-xl rounded-2xl border border-slate-800 bg-slate-900/80 p-4 text-left font-mono text-xs text-emerald-300 space-y-1.5">
          <div className="text-slate-400"># Harness Cash Benchmark (Claude Code + Antigravity + OpenCode):</div>
          <div>pnpm bench -- run --config configs/5p-cash-frontier-harness.json</div>
          <div className="text-slate-400 pt-2"># Oder kostenloser Smoke-Test:</div>
          <div>pnpm bench:smoke</div>
        </div>
      </div>
    );
  }

  const state = detail?.state;
  const broadcast = tvCamEnabled ? detail?.broadcastCards ?? null : null;
  const latestTraces = [...(detail?.traces ?? [])].reverse();
  const totalCostUsd = (detail?.traces ?? []).reduce((s, t) => s + (t.costUsd ?? 0), 0);

  const openFullReplay = () => {
    if (!detail || !state || detail.hands.length === 0) return;
    const replay: ReplayGameData = {
      title: String(detail.metadata?.runName ?? `Live Game ${detail.gameId.slice(0, 8)}`),
      gameId: detail.gameId,
      seed: String(detail.metadata?.seed ?? 'live'),
      mode: state.mode,
      variant: state.variant,
      handsPlayed: detail.hands.length,
      players: state.players.map((p, idx) => ({
        playerId: p.id,
        name: p.name,
        model: String(p.metadata?.model ?? p.kind),
        seatIndex: p.seatIndex,
        placement: idx + 1,
        endingChips: Math.round(p.chips),
        netChips: Math.round(p.chips - p.startingChips),
        sngPoints: 0,
      })),
      hands: detail.hands,
      traces: detail.traces,
    };
    onInspectAsReplay(replay);
  };

  return (
    <div className="space-y-5">
      {/* Live Tables Selector Strip */}
      <div className="flex flex-wrap items-center gap-2.5">
        {liveGames.map((g) => {
          const isRunning = g.phase !== 'ENDED';
          const isSelected = g.gameId === selectedGameId;
          const gameIdx = typeof g.metadata?.gameIndex === 'number' ? g.metadata.gameIndex + 1 : null;
          return (
            <button
              key={g.gameId}
              onClick={() => setSelectedGameId(g.gameId)}
              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition cursor-pointer ${
                isSelected
                  ? 'border-emerald-400 bg-emerald-500/15 text-white shadow-lg shadow-emerald-500/10'
                  : 'border-slate-800 bg-slate-900/70 text-slate-300 hover:border-slate-600'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  isRunning ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'
                }`}
              />
              <span>
                {gameIdx ? `Game #${gameIdx}` : g.gameId.slice(0, 8)} · Hand #{g.handNumber + (isRunning ? 1 : 0)}
              </span>
              <span className="rounded bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-mono text-slate-300">
                {g.phase}
              </span>
              {(g.thinkingCount ?? 0) > 0 && (
                <span className="text-[10px] text-amber-300">🧠 {g.thinkingCount}</span>
              )}
            </button>
          );
        })}
      </div>

      {!detail || !state ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-10 text-center text-slate-400">
          Verbinde mit Live-Tisch…
        </div>
      ) : (
        <>
          {/* Live Control Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${
                  state.phase !== 'ENDED'
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    state.phase !== 'ENDED' ? 'bg-emerald-400 animate-ping' : 'bg-amber-400'
                  }`}
                />
                {state.phase !== 'ENDED' ? `LIVE · ${state.phase}` : 'TURNIER BEENDET'}
              </span>
              <span className="text-sm font-bold text-white">
                {String(detail.metadata?.runName ?? 'Triple Action Poker Table')}
              </span>
              <span className="text-xs font-mono text-slate-400">
                {sseConnected ? 'SSE aktiv' : 'Polling…'} · Kosten bisher: ${totalCostUsd.toFixed(4)}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {detail.broadcastCards && (
                <button
                  onClick={() => setTvCamEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    tvCamEnabled
                      ? 'border-sky-400/50 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-slate-950 text-slate-400'
                  }`}
                >
                  {tvCamEnabled ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  TV Cam {tvCamEnabled ? 'AN' : 'AUS'}
                </button>
              )}

              {detail.hands.length > 0 && (
                <button
                  onClick={openFullReplay}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition cursor-pointer"
                >
                  <Play className="h-3.5 w-3.5" /> Hand-Replay ({detail.hands.length})
                </button>
              )}
            </div>
          </div>

          {/* Main Grid: Poker Table (wide left) + Live Feed (right) */}
          <div className="grid gap-5 xl:grid-cols-12">
            <div className="xl:col-span-8 2xl:col-span-9 space-y-4">
              {/* Live Poker Felt */}
              <div className="poker-rail rounded-3xl p-3">
                <div className="poker-felt rounded-2xl border border-emerald-400/20 p-5 space-y-5">
                  {/* Hand Info Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-400/15 pb-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="rounded-full bg-black/45 px-3 py-1 font-mono font-bold text-emerald-200 border border-emerald-400/25">
                        HAND #{state.handNumber + (state.phase === 'ENDED' || state.phase === 'PAYOUT' ? 0 : 1)} · BASE ×{state.payoutBase}
                      </span>
                      <span className="rounded-full bg-slate-900/80 px-2.5 py-1 font-mono font-bold text-sky-200 border border-sky-400/30">
                        PHASE: {state.phase}
                      </span>
                      {state.nosebleedThisHand && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/25 px-2.5 py-1 font-bold text-rose-200 border border-rose-400/40">
                          <Flame className="h-3 w-3" /> NOSEBLEED
                        </span>
                      )}
                      {state.boards[1]?.isMystery && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/25 px-2.5 py-1 font-bold text-purple-200 border border-purple-400/40">
                          <Sparkles className="h-3 w-3" /> MYSTERY ×{state.nosebleedThisHand ? 8 : 4}
                        </span>
                      )}
                    </div>

                    {state.phase === 'ENDED' && state.sitAndGo?.winnerId && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/25 border border-amber-300/60 px-3 py-1 text-xs font-extrabold text-amber-200">
                        <Crown className="h-3.5 w-3.5" /> SIEGER:{' '}
                        {state.players.find((p) => p.id === state.sitAndGo?.winnerId)?.name}
                      </span>
                    )}
                  </div>

                  {/* 3 Community Boards */}
                  <div className="grid gap-3 md:grid-cols-3">
                    {([0, 1, 2] as BoardId[]).map((bid) => {
                      const pubBoard = state.boards[bid];
                      const tvBoard = broadcast?.boards[bid];
                      const cards = tvBoard && tvBoard.cards.length > 0 ? tvBoard.cards : pubBoard?.cards ?? [];
                      const isMystery = pubBoard?.isMystery ?? false;
                      const doublers = state.players.filter(
                        (p) => !p.eliminated && p.actions.fold !== bid && p.actions.doubles.includes(bid),
                      ).length;

                      return (
                        <div
                          key={bid}
                          className={`rounded-2xl border p-3.5 ${
                            isMystery
                              ? 'border-purple-400/45 bg-purple-950/35'
                              : 'border-emerald-300/20 bg-black/30'
                          }`}
                        >
                          <div className="flex items-center justify-between mb-2">
                            <span className="text-xs font-bold uppercase tracking-wider text-emerald-100">
                              Board {bid + 1}
                            </span>
                            <div className="flex items-center gap-1">
                              {isMystery && (
                                <span className="rounded bg-purple-500/30 border border-purple-400/50 px-1.5 py-0.5 text-[10px] font-bold text-purple-200">
                                  MYSTERY {tvCamEnabled ? '(TV)' : `×${state.nosebleedThisHand ? 8 : 4}`}
                                </span>
                              )}
                              {doublers > 0 && (
                                <span className="rounded bg-amber-500/25 border border-amber-400/50 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                                  DBL ×{Math.pow(2, doublers)}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center justify-center gap-1.5 min-h-[60px]">
                            {cards.length === 0 ? (
                              <span className="text-xs text-emerald-200/40 italic">
                                {state.phase === 'SELECTING' ? 'Selecting läuft…' : '—'}
                              </span>
                            ) : (
                              cards.map((c, idx) => (
                                <PlayingCard
                                  key={`${bid}-${idx}`}
                                  code={c}
                                  size="md"
                                  faceDown={c === '??'}
                                  mystery={isMystery && c === '??'}
                                />
                              ))
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Seated Players */}
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
                    {state.players.map((p) => {
                      const thinking = thinkingByPlayerId.get(p.id);
                      const isDealer = state.dealerId === p.id;
                      const isActiveBet = state.phase === 'BETTING' && state.activePlayerId === p.id;
                      const tvPlayer = broadcast?.players[p.id];
                      const elapsedSec = thinking
                        ? Math.max(0, (nowMs - new Date(thinking.startedAt).getTime()) / 1000)
                        : null;
                      const remainingSec =
                        thinking?.deadlineAt
                          ? Math.max(0, (new Date(thinking.deadlineAt).getTime() - nowMs) / 1000)
                          : null;
                      const isCriticalTime = remainingSec !== null && remainingSec <= 5;

                      return (
                        <div
                          key={p.id}
                          className={`rounded-2xl border p-3 transition ${
                            p.eliminated
                              ? 'border-slate-800 bg-black/45 opacity-50'
                              : thinking
                                ? 'border-amber-400 bg-slate-950/90 ring-2 ring-amber-400/35 shadow-lg shadow-amber-500/10'
                                : isActiveBet
                                  ? 'border-sky-400 bg-slate-950/85'
                                  : 'border-emerald-300/20 bg-slate-950/75'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-white truncate">{p.name}</span>
                                <HarnessBadge
                                  harness={typeof p.metadata?.harness === 'string' ? p.metadata.harness : undefined}
                                  type={typeof p.metadata?.type === 'string' ? p.metadata.type : undefined}
                                />
                                {isDealer && (
                                  <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-400 text-[9px] font-black text-slate-950">
                                    D
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400 truncate">
                                {String(p.metadata?.model ?? p.kind)}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className="font-mono text-xs font-bold text-white">{p.chips}</div>
                              <div className="text-[10px] text-slate-500">Seat {p.seatIndex + 1}</div>
                            </div>
                          </div>

                          {/* Live Thinking / Phase Status */}
                          <div className="mt-2 min-h-[22px]">
                            {p.eliminated ? (
                              <span className="inline-block rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                                ELIMINIERT
                              </span>
                            ) : thinking ? (
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-lg border px-2 py-0.5 text-[10px] font-bold ${
                                  isCriticalTime
                                    ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse'
                                    : 'bg-amber-400/20 border-amber-400/40 text-amber-200'
                                }`}
                              >
                                <Loader2 className="h-3 w-3 animate-spin" />
                                Denkt ({thinking.phase})…{' '}
                                {remainingSec !== null
                                  ? `⏱ ${remainingSec.toFixed(1)}s`
                                  : `${elapsedSec?.toFixed(1)}s`}
                              </span>
                            ) : (
                              <div className="flex flex-wrap items-center gap-1 text-[10px]">
                                {state.phase === 'SELECTING' && p.hasSelectedHands && (
                                  <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300 font-semibold">
                                    <CheckCircle2 className="h-3 w-3" /> Selected
                                  </span>
                                )}
                                {state.phase === 'MATCHING' && p.hasMatchedBoards && (
                                  <span className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-1.5 py-0.5 text-emerald-300 font-semibold">
                                    <CheckCircle2 className="h-3 w-3" /> Matched
                                  </span>
                                )}
                                {p.actions.hasActed && (
                                  <>
                                    {p.actions.doubles.length > 0 ? (
                                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300 font-bold">
                                        DBL {p.actions.doubles.map((b) => `B${b + 1}`).join(',')}
                                      </span>
                                    ) : (
                                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-400">
                                        No Double
                                      </span>
                                    )}
                                    {p.actions.fold !== null && (
                                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300 font-bold">
                                        FOLD B{p.actions.fold + 1}
                                      </span>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>

                          {/* Optional TV Cam Cards */}
                          {tvPlayer && !p.eliminated && (
                            <div className="mt-2 pt-2 border-t border-white/10">
                              {tvPlayer.pocketHands.length === 3 && tvPlayer.matches[0] !== null ? (
                                <div className="grid grid-cols-3 gap-1">
                                  {([0, 1, 2] as BoardId[]).map((bid) => {
                                    const idx = tvPlayer.matches[bid]!;
                                    const ph = tvPlayer.pocketHands[idx];
                                    const folded = p.actions.fold === bid;
                                    return (
                                      <div key={bid} className="rounded bg-slate-900/80 p-1 text-center">
                                        <div className="text-[9px] text-slate-400 mb-0.5">B{bid + 1}</div>
                                        <div className="flex justify-center gap-0.5">
                                          <PlayingCard code={ph[0]} size="xs" dimmed={folded} />
                                          <PlayingCard code={ph[1]} size="xs" dimmed={folded} />
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : tvPlayer.pocketHands.length === 3 ? (
                                <div className="flex items-center justify-between gap-1">
                                  {tvPlayer.pocketHands.map((ph, idx) => (
                                    <div key={idx} className="flex gap-0.5 rounded bg-slate-900/80 p-1">
                                      <PlayingCard code={ph[0]} size="xs" />
                                      <PlayingCard code={ph[1]} size="xs" />
                                    </div>
                                  ))}
                                </div>
                              ) : tvPlayer.hand.length > 0 ? (
                                <div className="flex flex-wrap gap-1">
                                  {tvPlayer.hand.map((c) => (
                                    <PlayingCard key={c} code={c} size="xs" />
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Latest Completed Hand Summary Banner */}
              {detail.latestHand && (
                <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold uppercase tracking-wider text-emerald-300">
                      Letzter Showdown — Hand #{detail.latestHand.handNumber} (Base ×{detail.latestHand.payoutBase})
                    </span>
                    {detail.latestHand.scoopPlayerId && (
                      <span className="rounded bg-amber-400/20 px-2 py-0.5 font-bold text-amber-200">
                        👑 SCOOP: {detail.latestHand.players[detail.latestHand.scoopPlayerId]?.name}
                      </span>
                    )}
                  </div>
                  <div className="grid gap-2 md:grid-cols-3 text-xs">
                    {detail.latestHand.boardResults.map((br) => (
                      <div key={br.boardId} className="rounded-xl border border-slate-800 bg-slate-950/70 p-2.5">
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-bold text-slate-200">Board {br.boardId + 1}</span>
                          <span className="text-[10px] text-amber-300 truncate max-w-[130px]">
                            {br.winners.map((wid) => detail.latestHand!.players[wid]?.name).join(' & ')}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-400 truncate">{br.winnerHandName}</div>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1 text-xs font-mono">
                    {Object.values(detail.latestHand.players).map((hp) => (
                      <span
                        key={hp.id}
                        className={`rounded-md px-2 py-0.5 ${
                          hp.netChips > 0
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : hp.netChips < 0
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {hp.name}: {hp.netChips > 0 ? `+${hp.netChips}` : hp.netChips} ({hp.chipsAfter})
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Right Column: Live LLM Reasoning Feed & Chip Chart */}
            <div className="xl:col-span-4 2xl:col-span-3 rounded-2xl border border-slate-800 bg-slate-900/75 flex flex-col overflow-hidden max-h-[calc(100vh-170px)] min-h-[540px]">
              <div className="grid grid-cols-2 border-b border-slate-800 bg-slate-950/60 text-xs font-semibold">
                <button
                  onClick={() => setSideTab('traces')}
                  className={`inline-flex items-center justify-center gap-1.5 py-3 transition cursor-pointer ${
                    sideTab === 'traces'
                      ? 'border-b-2 border-emerald-400 text-emerald-300 bg-slate-900/60'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Brain className="h-3.5 w-3.5" /> Live Reasoning ({latestTraces.length})
                </button>
                <button
                  onClick={() => setSideTab('chart')}
                  className={`inline-flex items-center justify-center gap-1.5 py-3 transition cursor-pointer ${
                    sideTab === 'chart'
                      ? 'border-b-2 border-emerald-400 text-emerald-300 bg-slate-900/60'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <TrendingUp className="h-3.5 w-3.5" /> Chip-Verlauf
                </button>
              </div>

              <div className="p-4 overflow-y-auto flex-1 space-y-3">
                {sideTab === 'traces' && (
                  <>
                    {latestTraces.length === 0 ? (
                      <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-6 text-center text-xs text-slate-400">
                        Sobald ein Modell seinen Zug abschließt, erscheinen hier sofort Begründung,
                        Aktion, Latenz und Token-Kosten in Echtzeit.
                      </div>
                    ) : (
                      latestTraces.slice(0, 60).map((tr, idx) => (
                        <div
                          key={`${tr.timestamp}-${idx}`}
                          className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-xs font-bold text-white">{tr.contestantName}</span>
                              <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
                                H{tr.handNumber} · {tr.phase}
                              </span>
                            </div>
                            <span className="shrink-0 text-[10px] font-mono text-slate-400">
                              {tr.latencyMs}ms · ${(tr.costUsd ?? 0).toFixed(4)}
                            </span>
                          </div>

                          {tr.reasoning && (
                            <p className="text-xs leading-relaxed text-slate-300 bg-slate-900/75 rounded-lg p-2.5 border border-slate-800/80 whitespace-pre-wrap max-h-48 overflow-y-auto">
                              {tr.reasoning}
                            </p>
                          )}

                          <div className="font-mono text-[10px] text-sky-300 bg-slate-900/90 rounded-lg px-2.5 py-1.5 overflow-x-auto">
                            {JSON.stringify(tr.action)}
                          </div>

                          {(tr.retries > 0 || tr.usedFallback || tr.timedOut) && (
                            <div className={`text-[10px] font-semibold ${tr.timedOut ? 'text-rose-400' : 'text-amber-300'}`}>
                              {tr.timedOut
                                ? `⏱ TIMEOUT (${tr.timeoutLimitMs ? `${tr.timeoutLimitMs / 1000}s` : 'limit'}) · AUTO-FALLBACK`
                                : `⚠ Retries: ${tr.retries}${tr.usedFallback ? ' · FALLBACK' : ''}`}
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </>
                )}

                {sideTab === 'chart' && (
                  <ChipChart
                    players={state.players.map((p, idx) => ({
                      playerId: p.id,
                      name: p.name,
                      model: String(p.metadata?.model ?? p.kind),
                      seatIndex: p.seatIndex,
                      placement: idx + 1,
                      endingChips: p.chips,
                      netChips: p.chips - p.startingChips,
                      sngPoints: 0,
                    }))}
                    hands={detail.hands}
                    currentHandIndex={Math.max(0, detail.hands.length - 1)}
                    onSelectHand={() => {}}
                  />
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
