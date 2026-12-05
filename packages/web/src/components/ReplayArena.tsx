import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Brain,
  ChevronLeft,
  ChevronRight,
  Crown,
  Flame,
  Pause,
  Play,
  ReceiptText,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import type { BoardId, ReplayGameData } from '../types';
import { ChipChart } from './ChipChart';
import { HarnessBadge } from './HarnessBadge';
import { PlayingCard } from './PlayingCard';

type ReplayStep = 'DEAL' | 'SELECTING' | 'MATCHING' | 'BETTING' | 'SHOWDOWN';

const STEPS: { key: ReplayStep; label: string }[] = [
  { key: 'DEAL', label: '1. Deal (7)' },
  { key: 'SELECTING', label: '2. Selecting' },
  { key: 'MATCHING', label: '3. Matching' },
  { key: 'BETTING', label: '4. Betting' },
  { key: 'SHOWDOWN', label: '5. Showdown' },
];

interface ReplayArenaProps {
  game: ReplayGameData;
  onBack: () => void;
}

export const ReplayArena: React.FC<ReplayArenaProps> = ({ game, onBack }) => {
  const [handIdx, setHandIdx] = useState(0);
  const [stepIdx, setStepIdx] = useState(4); // Default to SHOWDOWN so user immediately sees full hand
  const [isPlaying, setIsPlaying] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<'traces' | 'chart' | 'payouts'>('traces');
  const [selectedPlayerFilter, setSelectedPlayerFilter] = useState<string>('ALL');

  const hand = game.hands[handIdx];
  const step = STEPS[stepIdx].key;

  // Auto-playback timer
  useEffect(() => {
    if (!isPlaying) return;
    const timer = setInterval(() => {
      setStepIdx((prevStep) => {
        if (prevStep < STEPS.length - 1) return prevStep + 1;
        setHandIdx((prevHand) => {
          if (prevHand < game.hands.length - 1) return prevHand + 1;
          setIsPlaying(false);
          return prevHand;
        });
        return 0;
      });
    }, 1800);
    return () => clearInterval(timer);
  }, [isPlaying, game.hands.length]);

  const handTraces = useMemo(() => {
    if (!hand) return [];
    return game.traces.filter((t) => {
      if (t.handNumber !== hand.handNumber) return false;
      if (selectedPlayerFilter !== 'ALL' && t.playerId !== selectedPlayerFilter) return false;
      return true;
    });
  }, [game.traces, hand, selectedPlayerFilter]);

  if (!hand) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
        Keine Hände in diesem Spiel gefunden.
      </div>
    );
  }

  const orderedSeats = [...game.players].sort((a, b) => a.seatIndex - b.seatIndex);
  const showBoards = stepIdx >= 2;
  const showFullBoards = stepIdx >= 4;
  const showBets = stepIdx >= 3;
  const showShowdown = stepIdx >= 4;

  return (
    <div className="space-y-5">
      {/* Replay Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500 transition cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Zurück
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-white">{game.title}</h2>
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                {game.mode} · {game.variant}
              </span>
            </div>
            <p className="text-[11px] font-mono text-slate-400">
              Seed: {game.seed} · Hand {hand.handNumber} / {game.hands.length} · Payout Base: ×{hand.payoutBase}
            </p>
          </div>
        </div>

        {/* Hand & Playback Controls */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => {
              setHandIdx((i) => Math.max(0, i - 1));
              setStepIdx(4);
            }}
            disabled={handIdx === 0}
            className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-slate-200 disabled:opacity-35 hover:border-emerald-500/50 cursor-pointer"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <select
            value={handIdx}
            onChange={(e) => {
              setHandIdx(Number(e.target.value));
              setStepIdx(4);
            }}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-100"
          >
            {game.hands.map((h, i) => (
              <option key={h.handNumber} value={i}>
                Hand #{h.handNumber} (Base {h.payoutBase}
                {h.mysteryBoardIndex !== null ? ' · MYSTERY' : ''}
                {h.scoopPlayerId ? ' · SCOOP!' : ''})
              </option>
            ))}
          </select>

          <button
            onClick={() => {
              setHandIdx((i) => Math.min(game.hands.length - 1, i + 1));
              setStepIdx(4);
            }}
            disabled={handIdx === game.hands.length - 1}
            className="rounded-lg border border-slate-700 bg-slate-950 p-1.5 text-slate-200 disabled:opacity-35 hover:border-emerald-500/50 cursor-pointer"
          >
            <ChevronRight className="h-4 w-4" />
          </button>

          <button
            onClick={() => setIsPlaying((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
              isPlaying
                ? 'bg-amber-400 text-slate-950'
                : 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
            }`}
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying ? 'Pause' : 'Auto-Play'}
          </button>
        </div>
      </div>

      {/* Phase Scrubber */}
      <div className="grid grid-cols-5 gap-2">
        {STEPS.map((s, idx) => (
          <button
            key={s.key}
            onClick={() => {
              setIsPlaying(false);
              setStepIdx(idx);
            }}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold transition cursor-pointer ${
              idx === stepIdx
                ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200 shadow-lg shadow-emerald-500/10'
                : idx < stepIdx
                  ? 'border-slate-700 bg-slate-900/70 text-slate-300 hover:border-slate-500'
                  : 'border-slate-800/80 bg-slate-950/50 text-slate-500 hover:text-slate-300'
            }`}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* Main Layout: Poker Table (wide left) + Inspector (right) */}
      <div className="grid gap-5 xl:grid-cols-12">
        <div className="xl:col-span-8 2xl:col-span-9 space-y-4">
          {/* Poker Felt Arena */}
          <div className="poker-rail rounded-3xl p-3">
            <div className="poker-felt rounded-2xl border border-emerald-400/20 p-5 space-y-5">
              {/* Hand Status Banner */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-400/15 pb-3">
                <div className="flex items-center gap-2 text-xs">
                  <span className="rounded-full bg-black/40 px-3 py-1 font-mono font-bold text-emerald-200 border border-emerald-400/25">
                    HAND #{hand.handNumber} · BASE ×{hand.payoutBase}
                  </span>
                  {hand.nosebleed && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/25 px-2.5 py-1 font-bold text-rose-200 border border-rose-400/40">
                      <Flame className="h-3 w-3" /> NOSEBLEED
                    </span>
                  )}
                  {hand.mysteryBoardIndex !== null && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-purple-500/25 px-2.5 py-1 font-bold text-purple-200 border border-purple-400/40">
                      <Sparkles className="h-3 w-3" /> MYSTERY ×{hand.nosebleed ? 8 : 4}
                    </span>
                  )}
                </div>

                {showShowdown && hand.scoopPlayerId && (
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400/25 border border-amber-300/60 px-3 py-1 text-xs font-extrabold text-amber-200 animate-pulse">
                    <Crown className="h-3.5 w-3.5" /> SCOOP BY {hand.players[hand.scoopPlayerId]?.name}! (×2 ALL BOARDS)
                  </span>
                )}
              </div>

              {/* 3 Community Boards */}
              <div className="grid gap-3 md:grid-cols-3">
                {([0, 1, 2] as BoardId[]).map((bid) => {
                  const initBoard = hand.initialBoards[bid];
                  const finalBoard = hand.finalBoards[bid];
                  const result = hand.boardResults[bid];
                  const isMystery = hand.mysteryBoardIndex === bid;
                  const cardsToDisplay = !showBoards
                    ? []
                    : showFullBoards
                      ? finalBoard.cards
                      : isMystery
                        ? initBoard.cards.map(() => '??')
                        : initBoard.cards;

                  const nonFoldedDoublers = Object.values(hand.players).filter(
                    (p) => p.actions.fold !== bid && p.actions.doubles.includes(bid),
                  ).length;

                  const winnerBestSet = new Set(showShowdown ? result.bestCards : []);

                  return (
                    <div
                      key={bid}
                      className={`rounded-2xl border p-3.5 transition ${
                        isMystery
                          ? 'border-purple-400/40 bg-purple-950/35'
                          : 'border-emerald-300/20 bg-black/30'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-2.5">
                        <span className="text-xs font-bold uppercase tracking-wider text-emerald-100">
                          Board {bid + 1}
                        </span>
                        <div className="flex items-center gap-1">
                          {isMystery && (
                            <span className="rounded bg-purple-500/30 border border-purple-400/50 px-1.5 py-0.5 text-[10px] font-bold text-purple-200">
                              MYSTERY ×{hand.nosebleed ? 8 : 4}
                            </span>
                          )}
                          {showBets && nonFoldedDoublers > 0 && (
                            <span className="rounded bg-amber-500/25 border border-amber-400/50 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
                              DBL ×{Math.pow(2, nonFoldedDoublers)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center justify-center gap-1.5 min-h-[64px]">
                        {cardsToDisplay.length === 0 ? (
                          <span className="text-xs text-emerald-200/40 italic">Wird nach Selecting gedealt</span>
                        ) : (
                          cardsToDisplay.map((c, idx) => (
                            <PlayingCard
                              key={`${bid}-${idx}`}
                              code={c}
                              size="md"
                              faceDown={c === '??'}
                              mystery={isMystery && c === '??'}
                              highlight={showShowdown && winnerBestSet.has(c)}
                            />
                          ))
                        )}
                      </div>

                      {showShowdown && result && (
                        <div className="mt-2.5 border-t border-white/10 pt-2 text-center">
                          <div className="text-[11px] font-bold text-amber-300 truncate">
                            {result.winners.length > 0
                              ? `🏆 ${result.winners.map((wid) => hand.players[wid]?.name).join(' & ')}`
                              : 'Alle gefoldet'}
                          </div>
                          <div className="text-[10px] text-emerald-100/75 truncate">{result.winnerHandName}</div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* 5 Player Seats */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
                {orderedSeats.map((seat) => {
                  const hp = hand.players[seat.playerId];
                  const isDealer = hand.dealerId === seat.playerId;

                  if (!hp) {
                    return (
                      <div
                        key={seat.playerId}
                        className="rounded-2xl border border-slate-800/70 bg-black/40 p-3 opacity-50"
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-semibold text-slate-400">{seat.name}</span>
                          <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                            ELIMINIERT (#{seat.placement})
                          </span>
                        </div>
                        <div className="mt-1 text-[10px] font-mono text-slate-500">{seat.model}</div>
                      </div>
                    );
                  }

                  const netChips = hp.netChips;
                  const bustedNow = hand.bustedPlayerIds.includes(seat.playerId);

                  return (
                    <div
                      key={seat.playerId}
                      onClick={() =>
                        setSelectedPlayerFilter((cur) => (cur === seat.playerId ? 'ALL' : seat.playerId))
                      }
                      className={`rounded-2xl border p-3 transition cursor-pointer ${
                        selectedPlayerFilter === seat.playerId
                          ? 'border-sky-400 bg-slate-900/90 ring-1 ring-sky-400/50'
                          : 'border-emerald-300/20 bg-slate-950/75 hover:border-emerald-300/45'
                      }`}
                    >
                      {/* Seat Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-white truncate">{hp.name}</span>
                            {isDealer && (
                              <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-400 text-[9px] font-black text-slate-950">
                                D
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400 truncate">{seat.model}</div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono text-xs font-bold text-white">
                            {showShowdown ? hp.chipsAfter : hp.chipsBefore}
                          </div>
                          {showShowdown && (
                            <div
                              className={`font-mono text-[10px] font-bold ${
                                netChips > 0
                                  ? 'text-emerald-400'
                                  : netChips < 0
                                    ? 'text-rose-400'
                                    : 'text-slate-400'
                              }`}
                            >
                              {netChips > 0 ? `+${netChips}` : netChips}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Cards area by Replay Step */}
                      <div className="mt-2.5">
                        {step === 'DEAL' && (
                          <div className="flex flex-wrap gap-1">
                            {hp.dealtHand.map((c) => (
                              <PlayingCard key={c} code={c} size="xs" />
                            ))}
                          </div>
                        )}

                        {step === 'SELECTING' && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-1">
                              {hp.pocketHands.map((ph, idx) => (
                                <div key={idx} className="rounded-lg bg-slate-900/90 border border-slate-700/70 p-1">
                                  <div className="text-[9px] text-center text-slate-400 mb-0.5">P{idx}</div>
                                  <div className="flex gap-0.5">
                                    <PlayingCard code={ph[0]} size="xs" />
                                    <PlayingCard code={ph[1]} size="xs" />
                                  </div>
                                </div>
                              ))}
                            </div>
                            {hp.discardedCard && (
                              <div className="flex items-center gap-1.5 text-[10px] text-slate-400">
                                <span>Discard:</span>
                                <PlayingCard code={hp.discardedCard} size="xs" dimmed />
                              </div>
                            )}
                          </div>
                        )}

                        {stepIdx >= 2 && (
                          <div className="grid grid-cols-3 gap-1">
                            {([0, 1, 2] as BoardId[]).map((bid) => {
                              const pIdx = hp.matches[bid];
                              const ph = hp.pocketHands[pIdx];
                              const isFolded = showBets && hp.actions.fold === bid;
                              const isDoubled = showBets && hp.actions.doubles.includes(bid);
                              const br = hand.boardResults[bid];
                              const wonBoard = showShowdown && br.winners.includes(seat.playerId);

                              return (
                                <div
                                  key={bid}
                                  className={`rounded-lg border p-1 text-center ${
                                    wonBoard
                                      ? 'border-amber-400/70 bg-amber-400/15'
                                      : isFolded
                                        ? 'border-rose-500/30 bg-rose-950/30'
                                        : 'border-slate-700/70 bg-slate-900/80'
                                  }`}
                                >
                                  <div className="flex items-center justify-between text-[9px] mb-0.5 px-0.5">
                                    <span className="font-bold text-slate-300">B{bid + 1}</span>
                                    {isDoubled && <span className="text-amber-300 font-black">×2</span>}
                                    {isFolded && <span className="text-rose-400 font-bold">F</span>}
                                  </div>
                                  <div className="flex justify-center gap-0.5">
                                    <PlayingCard code={ph[0]} size="xs" dimmed={isFolded} highlight={wonBoard} />
                                    <PlayingCard code={ph[1]} size="xs" dimmed={isFolded} highlight={wonBoard} />
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {showShowdown && bustedNow && (
                        <div className="mt-2 rounded bg-rose-500/20 border border-rose-500/40 px-2 py-0.5 text-center text-[10px] font-bold text-rose-200">
                          BUSTED OUT THIS HAND
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Betting Timeline Strip */}
          {showBets && hand.bettingEvents.length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-3.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                Betting-Reihenfolge (ab links vom Dealer)
              </div>
              <div className="flex flex-wrap gap-2">
                {hand.bettingEvents.map((ev, idx) => (
                  <div
                    key={`${ev.playerId}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-1 text-xs"
                  >
                    <span className="text-slate-500 font-mono">{idx + 1}.</span>
                    <span className="font-semibold text-slate-100">{ev.playerName}</span>
                    {ev.doubles.length > 0 ? (
                      <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                        DBL {ev.doubles.map((b) => `B${b + 1}`).join(',')}
                      </span>
                    ) : (
                      <span className="text-[10px] text-slate-500">no dbl</span>
                    )}
                    {ev.fold !== null && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300">
                        FOLD B{ev.fold + 1}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Side Panel: Reasoning Traces / Chip Chart / Payouts */}
        <div className="xl:col-span-4 2xl:col-span-3 rounded-2xl border border-slate-800 bg-slate-900/75 flex flex-col overflow-hidden max-h-[calc(100vh-170px)] min-h-[540px]">
          <div className="grid grid-cols-3 border-b border-slate-800 bg-slate-950/60 text-xs font-semibold">
            <button
              onClick={() => setInspectorTab('traces')}
              className={`inline-flex items-center justify-center gap-1.5 py-3 transition cursor-pointer ${
                inspectorTab === 'traces'
                  ? 'border-b-2 border-emerald-400 text-emerald-300 bg-slate-900/60'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Brain className="h-3.5 w-3.5" /> LLM Traces
            </button>
            <button
              onClick={() => setInspectorTab('chart')}
              className={`inline-flex items-center justify-center gap-1.5 py-3 transition cursor-pointer ${
                inspectorTab === 'chart'
                  ? 'border-b-2 border-emerald-400 text-emerald-300 bg-slate-900/60'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <TrendingUp className="h-3.5 w-3.5" /> Chips
            </button>
            <button
              onClick={() => setInspectorTab('payouts')}
              className={`inline-flex items-center justify-center gap-1.5 py-3 transition cursor-pointer ${
                inspectorTab === 'payouts'
                  ? 'border-b-2 border-emerald-400 text-emerald-300 bg-slate-900/60'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ReceiptText className="h-3.5 w-3.5" /> Payouts
            </button>
          </div>

          <div className="p-4 overflow-y-auto flex-1 space-y-3">
            {inspectorTab === 'traces' && (
              <>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-400">
                    Hand #{hand.handNumber} ({handTraces.length} Entscheidungen)
                  </span>
                  {selectedPlayerFilter !== 'ALL' && (
                    <button
                      onClick={() => setSelectedPlayerFilter('ALL')}
                      className="text-sky-400 hover:underline cursor-pointer"
                    >
                      Alle Spieler zeigen
                    </button>
                  )}
                </div>

                {handTraces.length === 0 ? (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-5 text-center text-xs text-slate-400">
                    Für diese Hand sind keine LLM-Traces gespeichert (z. B. Demo-Bot-Turnier).
                    Starte einen Benchmark-Run mit OpenRouter oder <code className="text-emerald-300">pnpm bench:smoke</code>, um Reasoning-Traces zu sehen.
                  </div>
                ) : (
                  handTraces.map((tr, idx) => (
                    <div
                      key={`${tr.playerId}-${tr.phase}-${idx}`}
                      className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-bold text-white">{tr.contestantName}</span>
                          <HarnessBadge harness={tr.harness} />
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-mono text-emerald-300">
                            {tr.phase}
                          </span>
                        </div>
                        <span className="text-[10px] font-mono text-slate-400">
                          {tr.latencyMs}ms · {tr.totalTokens} tok
                        </span>
                      </div>

                      {tr.reasoning && (
                        <p className="text-xs leading-relaxed text-slate-300 bg-slate-900/70 rounded-lg p-2.5 border border-slate-800/80 whitespace-pre-wrap">
                          {tr.reasoning}
                        </p>
                      )}

                      <div className="font-mono text-[10px] text-sky-300 bg-slate-900/90 rounded-lg px-2.5 py-1.5 overflow-x-auto">
                        {JSON.stringify(tr.action)}
                      </div>

                      {(tr.retries > 0 || tr.usedFallback) && (
                        <div className="text-[10px] text-amber-300 font-semibold">
                          ⚠ Retries: {tr.retries} {tr.usedFallback ? '· FALLBACK USED' : ''}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </>
            )}

            {inspectorTab === 'chart' && (
              <ChipChart
                players={game.players}
                hands={game.hands}
                currentHandIndex={handIdx}
                onSelectHand={(idx) => {
                  setHandIdx(idx);
                  setStepIdx(4);
                }}
              />
            )}

            {inspectorTab === 'payouts' && (
              <div className="space-y-3">
                {hand.boardResults.map((br) => (
                  <div
                    key={br.boardId}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">
                        Board {br.boardId + 1} {br.wasMystery ? '(Mystery)' : ''}
                      </span>
                      <span className="text-[11px] font-semibold text-amber-300">{br.winnerHandName}</span>
                    </div>
                    <div className="space-y-1">
                      {Object.entries(br.payoutBreakdown).map(([pid, bd]) => (
                        <div
                          key={pid}
                          className="flex items-center justify-between text-xs border-t border-slate-800/70 pt-1"
                        >
                          <span className="text-slate-300 truncate">
                            {hand.players[pid]?.name}
                            {bd.folded && <span className="ml-1 text-[10px] text-rose-400">(folded)</span>}
                            {bd.is72 && bd.final > 0 && (
                              <span className="ml-1 text-[10px] text-purple-300">(7-2 ×2)</span>
                            )}
                          </span>
                          <span
                            className={`font-mono font-bold ${
                              bd.final > 0
                                ? 'text-emerald-400'
                                : bd.final < 0
                                  ? 'text-rose-400'
                                  : 'text-slate-500'
                            }`}
                          >
                            {bd.final > 0 ? `+${bd.final}` : bd.final}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
