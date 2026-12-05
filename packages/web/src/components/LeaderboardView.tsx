import React from 'react';
import {
  ArrowLeft,
  Award,
  Banknote,
  BarChart3,
  ChevronRight,
  Clock,
  Coins,
  Cpu,
  Filter,
  Globe,
  Layers,
  Play,
  Sparkles,
  Target,
  Trash2,
  Trophy,
} from 'lucide-react';
import type {
  AggregatedModelMetrics,
  ContestantMetrics,
  GlobalLeaderboardData,
  RunListEntry,
  RunSummary,
} from '../types';

import { HarnessBadge } from './HarnessBadge';

export interface LeaderboardFilters {
  includeMock: boolean;
  variant: string;
  harness: string;
}

interface LeaderboardViewProps {
  benchmarkMode: 'CASH' | 'SIT_N_GO';
  globalData: GlobalLeaderboardData | null;
  filters: LeaderboardFilters;
  onChangeFilters: (next: LeaderboardFilters) => void;
  runs: RunListEntry[];
  selectedRunId: string | null;
  runSummary: RunSummary | null;
  loading: boolean;
  onSelectRun: (runId: string | null) => void;
  onDeleteRun: (runId: string) => void;
  onOpenGameReplay: (runId: string, gameIndex: number) => void;
  onLaunchDemo: (variant: 'normal' | 'nosebleed') => void;
}

const MEDAL_STYLES = [
  'bg-amber-400/20 text-amber-300 border-amber-400/40',
  'bg-slate-300/20 text-slate-200 border-slate-300/40',
  'bg-orange-500/20 text-orange-300 border-orange-500/40',
];

export const LeaderboardView: React.FC<LeaderboardViewProps> = ({
  benchmarkMode,
  globalData,
  filters,
  onChangeFilters,
  runs,
  selectedRunId,
  runSummary,
  loading,
  onSelectRun,
  onDeleteRun,
  onOpenGameReplay,
  onLaunchDemo,
}) => {
  const isCash = benchmarkMode === 'CASH';
  const modeLabel = isCash ? 'Cash Game Benchmark' : "Sit'n'Go Benchmark";
  const modeRuns = runs.filter((r) => r.mode === benchmarkMode);

  // === LEVEL 2: SINGLE BENCHMARK DETAIL VIEW ===
  if (selectedRunId) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => onSelectRun(null)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25 transition cursor-pointer"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> {modeLabel} (Gesamt-Aggregation)
            </button>

            <select
              value={selectedRunId}
              onChange={(e) => onSelectRun(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-sm font-medium text-slate-100 focus:border-emerald-500 focus:outline-none"
            >
              {modeRuns.map((r) => (
                <option key={r.runId} value={r.runId}>
                  {r.name} ({r.variant}) — {r.gamesCompleted}/{r.totalGames} Games [{r.status}]
                </option>
              ))}
            </select>

            <button
              onClick={() => onDeleteRun(selectedRunId)}
              title="Diesen Run löschen"
              className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs font-semibold text-slate-400 hover:border-rose-500/50 hover:text-rose-300 transition cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" /> Löschen
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isCash && (runSummary?.config?.handsPerGame ?? runSummary?.config?.maxHands) && (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-mono text-emerald-200">
                <Layers className="h-3.5 w-3.5" />
                {runSummary?.config?.handsPerGame ?? runSummary?.config?.maxHands} Hände / Tisch
              </div>
            )}
            {runSummary?.config?.timeoutsMs && (
              <div className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-mono text-slate-300">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                Shot Clock: S {(runSummary.config.timeoutsMs.SELECTING ?? 20000) / 1000}s / M{' '}
                {(runSummary.config.timeoutsMs.MATCHING ?? 25000) / 1000}s / B{' '}
                {(runSummary.config.timeoutsMs.BETTING ?? 20000) / 1000}s
              </div>
            )}
          </div>
        </div>

        {loading || !runSummary ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-12 text-center text-slate-400">
            Lade Benchmark-Details…
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
              <KpiCard
                icon={isCash ? <Banknote className="h-5 w-5 text-emerald-400" /> : <Trophy className="h-5 w-5 text-amber-400" />}
                label="Format"
                value={`${runSummary.config.mode} · ${runSummary.config.variant.toUpperCase()}`}
                sub={runSummary.config.duplicateDeals ? 'Duplicate Deals (Seed-Rotated)' : 'Standard Deals'}
              />
              <KpiCard
                icon={<BarChart3 className="h-5 w-5 text-sky-400" />}
                label="Tische / Hände"
                value={`${runSummary.gamesCompleted}/${runSummary.totalGames} Tables`}
                sub={`${runSummary.totalHandsPlayed} gespielte Hände`}
              />
              <KpiCard
                icon={<Award className="h-5 w-5 text-amber-400" />}
                label={isCash ? 'EV-Spitzenreiter' : 'Turnier-Sieger'}
                value={runSummary.leaderboard[0]?.name ?? '—'}
                sub={
                  runSummary.leaderboard[0]
                    ? isCash
                      ? `${runSummary.leaderboard[0].netUnitsPer100Hands >= 0 ? '+' : ''}${runSummary.leaderboard[0].netUnitsPer100Hands.toFixed(1)} Units/100h (${runSummary.leaderboard[0].totalNetChips >= 0 ? '+' : ''}${runSummary.leaderboard[0].totalNetChips} Chips)`
                      : `Elo ${runSummary.leaderboard[0].rating} · ${(runSummary.leaderboard[0].winRate * 100).toFixed(0)}% Win Rate`
                    : ''
                }
              />
              <KpiCard
                icon={<Coins className="h-5 w-5 text-purple-400" />}
                label="Run-Kosten"
                value={`$${runSummary.totalCostUsd.toFixed(4)}`}
                sub={`${runSummary.leaderboard.reduce((s, m) => s + m.totalTokens, 0).toLocaleString()} Tokens`}
              />
            </div>

            <MetricsTable
              mode={benchmarkMode}
              title={`Einzel-Benchmark — ${runSummary.name}`}
              subtitle={runSummary.description}
              badge={runSummary.status}
              rows={runSummary.leaderboard}
              showRunsColumn={false}
            />

            <div className="grid gap-6 xl:grid-cols-2">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Target className="h-4 w-4 text-sky-400" />
                  <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                    Triple-Action Strategie-Diagnostik
                  </h3>
                </div>
                <div className="space-y-3">
                  {runSummary.leaderboard.map((m) => (
                    <StrategyRow key={m.contestantId} m={m} />
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Cpu className="h-4 w-4 text-emerald-400" />
                    <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                      {isCash ? 'Cash-Tische & Replays' : 'Turniere & Replays'} ({runSummary.games.length})
                    </h3>
                  </div>
                  <span className="text-xs text-slate-400">Klicken zum Inspizieren</span>
                </div>

                {runSummary.games.length === 0 ? (
                  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
                    Noch kein abgeschlossener Tisch in diesem Run.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                    {runSummary.games.map((g) => (
                      <button
                        key={g.gameIndex}
                        onClick={() => onOpenGameReplay(runSummary.runId, g.gameIndex)}
                        className="w-full text-left rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 hover:border-emerald-500/50 hover:bg-slate-900 transition group cursor-pointer"
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs font-mono font-bold text-slate-200">
                              {isCash ? `Table #${g.gameIndex + 1}` : `Game #${g.gameIndex + 1}`}
                            </span>
                            <span className="text-xs text-slate-400">
                              Rotation {g.seatRotation} · {g.handsPlayed} Hände
                            </span>
                          </div>
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 group-hover:translate-x-0.5 transition">
                            Replay öffnen <Play className="h-3 w-3" />
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {g.standings.map((s) => (
                            <span
                              key={s.contestantId}
                              className={`rounded-md px-2 py-0.5 text-[11px] font-medium font-mono ${
                                s.placement === 1
                                  ? 'bg-amber-400/20 text-amber-200 border border-amber-400/30'
                                  : 'bg-slate-800/80 text-slate-300'
                              }`}
                            >
                              #{s.placement} {s.name} ({s.netChips >= 0 ? `+${s.netChips}` : s.netChips})
                            </span>
                          ))}
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    );
  }

  // === LEVEL 1 (DEFAULT): GLOBAL AGGREGATED BENCHMARK LEADERBOARD (CASH OR SNG) ===
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
            {isCash ? <Banknote className="h-4 w-4" /> : <Trophy className="h-4 w-4 text-amber-400" />}
            {modeLabel} · Gesamt-Aggregation
          </div>

          <div className="h-4 w-px bg-slate-700 hidden sm:block" />

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <button
              onClick={() => onChangeFilters({ ...filters, includeMock: !filters.includeMock })}
              className={`rounded-lg border px-2.5 py-1.5 font-semibold transition cursor-pointer ${
                !filters.includeMock
                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                  : 'border-slate-700 bg-slate-950 text-slate-300'
              }`}
            >
              {filters.includeMock ? 'Alle Runs (inkl. Smoke/Mock)' : 'Nur echte LLMs + Anchor'}
            </button>

            <select
              value={filters.variant}
              onChange={(e) => onChangeFilters({ ...filters, variant: e.target.value })}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-semibold text-slate-200"
            >
              <option value="ALL">Alle Varianten</option>
              <option value="normal">Normal</option>
              <option value="nosebleed">Nosebleed</option>
            </select>

            <select
              value={filters.harness}
              onChange={(e) => onChangeFilters({ ...filters, harness: e.target.value })}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-semibold text-slate-200"
            >
              <option value="ALL">Alle Harnesses</option>
              <option value="claude-code">Claude Code</option>
              <option value="antigravity">Antigravity</option>
              <option value="opencode">OpenCode</option>
              <option value="codex">Codex</option>
              <option value="openrouter">OpenRouter Direct</option>
            </select>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onLaunchDemo('normal')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 transition cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" /> {isCash ? 'Live Demo Cash (10 Hände)' : 'Live Demo SNG'}
          </button>
          <button
            onClick={() => onLaunchDemo('nosebleed')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 transition cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5" /> Nosebleed Demo
          </button>
        </div>
      </div>

      {globalData && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <KpiCard
            icon={<Globe className="h-5 w-5 text-emerald-400" />}
            label={isCash ? 'Aggregierte Cash-Runs' : 'Aggregierte SNG-Runs'}
            value={`${globalData.totalRuns} Runs`}
            sub={`${globalData.leaderboard.length} gelistete Modelle`}
          />
          <KpiCard
            icon={<BarChart3 className="h-5 w-5 text-sky-400" />}
            label={isCash ? 'Cash-Tische / Hände' : 'SNG-Turniere / Hände'}
            value={`${globalData.totalGames} ${isCash ? 'Tables' : 'Games'}`}
            sub={`${globalData.totalHands} Hände insgesamt`}
          />
          <KpiCard
            icon={isCash ? <Banknote className="h-5 w-5 text-emerald-400" /> : <Trophy className="h-5 w-5 text-amber-400" />}
            label={isCash ? 'Cash-Spitzenreiter (Units/100h)' : 'SNG-Spitzenreiter (Elo)'}
            value={globalData.leaderboard[0]?.name ?? '—'}
            sub={
              globalData.leaderboard[0]
                ? isCash
                  ? `${globalData.leaderboard[0].netUnitsPer100Hands >= 0 ? '+' : ''}${globalData.leaderboard[0].netUnitsPer100Hands.toFixed(1)} Units/100h · ${globalData.leaderboard[0].handsPlayed} Hände`
                  : `Elo ${globalData.leaderboard[0].rating} · ${(globalData.leaderboard[0].winRate * 100).toFixed(0)}% Win Rate`
                : 'Noch keine abgeschlossenen Runs'
            }
          />
          <KpiCard
            icon={<Coins className="h-5 w-5 text-purple-400" />}
            label="Gesamtkosten (OpenRouter)"
            value={`$${globalData.totalCostUsd.toFixed(4)}`}
            sub={`${globalData.leaderboard.reduce((s, m) => s + m.totalTokens, 0).toLocaleString()} Tokens`}
          />
        </div>
      )}

      {loading && !globalData ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-12 text-center text-slate-400">
          Berechne {modeLabel}…
        </div>
      ) : globalData && globalData.leaderboard.length > 0 ? (
        <MetricsTable
          mode={benchmarkMode}
          title={
            isCash
              ? 'Globales Cash-Game-Leaderboard (Aggregiert über alle Cash-Benchmarks)'
              : "Globales Sit'n'Go-Leaderboard (Aggregiert über alle SNG-Benchmarks)"
          }
          subtitle={
            isCash
              ? 'Sortiert nach Net Units / 100 Hands (EV), handgewichtet über alle abgeschlossenen Cash-Tische.'
              : 'Sortiert nach übergreifendem Multiplayer-Elo & SNG-Punkten über alle abgeschlossenen Turniere.'
          }
          badge={`${globalData.totalRuns} RUNS · ${globalData.totalHands} HANDS`}
          rows={globalData.leaderboard}
          showRunsColumn={true}
        />
      ) : (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-10 text-center space-y-3">
          <div className="text-base font-bold text-white">
            Noch keine abgeschlossenen {isCash ? 'Cash-Game' : "Sit'n'Go"}-Benchmarks für diese Filter
          </div>
          <p className="text-xs text-slate-400 max-w-xl mx-auto">
            {isCash
              ? 'Starte einen Cash-Benchmark (z. B. pnpm bench -- run --config configs/5p-cash-frontier-single.json oder pnpm bench:smoke) oder aktiviere oben „Alle Runs (inkl. Smoke/Mock)“.'
              : 'Starte einen Sit\'n\'Go-Benchmark oder aktiviere oben „Alle Runs (inkl. Smoke/Mock)“.'}
          </p>
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-12">
        <div className="xl:col-span-7 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-bold text-white uppercase tracking-wider">
                Einzelne {isCash ? 'Cash' : "Sit'n'Go"}-Benchmarks ({modeRuns.length})
              </h3>
            </div>
            <span className="text-xs text-slate-400">Klicken für Detailansicht &amp; Replays</span>
          </div>

          {modeRuns.length === 0 ? (
            <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-6 text-center text-xs text-slate-400">
              Noch keine gespeicherten {isCash ? 'Cash' : "Sit'n'Go"}-Runs.
            </div>
          ) : (
            <div className="space-y-2.5">
              {modeRuns.map((r) => (
                <div
                  key={r.runId}
                  className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/65 p-3.5 hover:border-emerald-500/50 hover:bg-slate-900/80 transition group"
                >
                  <button
                    onClick={() => onSelectRun(r.runId)}
                    className="flex-1 text-left cursor-pointer min-w-0"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-bold text-sm text-white truncate">{r.name}</span>
                        <span
                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                            r.status === 'completed'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                              : r.gamesCompleted === 0
                                ? 'bg-rose-500/15 text-rose-300 border border-rose-500/30'
                                : 'bg-amber-500/20 text-amber-200 border border-amber-500/30'
                          }`}
                        >
                          {r.status}
                        </span>
                        {r.isMockOnly && (
                          <span className="rounded-md bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-400">
                            Smoke/Mock
                          </span>
                        )}
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 group-hover:translate-x-0.5 transition">
                        Details <ChevronRight className="h-3.5 w-3.5" />
                      </span>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400 font-mono">
                      <span>{r.variant}</span>
                      <span>
                        {isCash ? 'Tables' : 'Games'}:{' '}
                        <strong className="text-slate-200">
                          {r.gamesCompleted}/{r.totalGames}
                        </strong>
                      </span>
                      {typeof r.totalHandsPlayed === 'number' && r.totalHandsPlayed > 0 && (
                        <span>{r.totalHandsPlayed} Hände</span>
                      )}
                      {typeof r.totalCostUsd === 'number' && r.totalCostUsd > 0 && (
                        <span className="text-purple-300">${r.totalCostUsd.toFixed(4)}</span>
                      )}
                      {r.topModel && <span className="text-amber-300">🏆 {r.topModel}</span>}
                    </div>

                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {r.contestants.map((c, idx) => (
                        <span
                          key={idx}
                          className="rounded bg-slate-900 border border-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                  </button>

                  <button
                    onClick={() => onDeleteRun(r.runId)}
                    title="Run löschen"
                    className="shrink-0 rounded-lg border border-slate-800 bg-slate-950 p-2 text-slate-500 hover:border-rose-500/50 hover:text-rose-300 transition cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="xl:col-span-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Target className="h-4 w-4 text-sky-400" />
            <h3 className="text-sm font-bold text-white uppercase tracking-wider">
              {isCash ? 'Cash Strategie-Diagnostik' : 'SNG Strategie-Diagnostik'}
            </h3>
          </div>
          {globalData && globalData.leaderboard.length > 0 ? (
            <div className="space-y-3">
              {globalData.leaderboard.map((m) => (
                <StrategyRow key={m.canonicalKey} m={m} />
              ))}
            </div>
          ) : (
            <div className="text-xs text-slate-400">Keine Daten für aktuelle Filter.</div>
          )}
        </div>
      </div>
    </div>
  );
};

const MetricsTable: React.FC<{
  mode: 'CASH' | 'SIT_N_GO';
  title: string;
  subtitle?: string;
  badge: string;
  rows: Array<ContestantMetrics | AggregatedModelMetrics>;
  showRunsColumn: boolean;
}> = ({ mode, title, subtitle, badge, rows, showRunsColumn }) => {
  const isCash = mode === 'CASH';

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70">
      <div className="border-b border-slate-800 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-white">{title}</h2>
          {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
        </div>
        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-300 uppercase">
          {badge}
        </span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-800 bg-slate-950/60 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="px-4 py-3">#</th>
              <th className="px-4 py-3">Modell</th>
              {showRunsColumn && <th className="px-4 py-3 text-right">Runs / Tische</th>}
              {isCash ? (
                <>
                  <th className="px-4 py-3 text-right">Units / 100h (EV)</th>
                  <th className="px-4 py-3 text-right">Net Chips</th>
                  <th className="px-4 py-3 text-right">Hände</th>
                  <th className="px-4 py-3 text-right">Match Opt %</th>
                  <th className="px-4 py-3 text-right">Double Win %</th>
                  <th className="px-4 py-3 text-right">Valid 1st %</th>
                  <th className="px-4 py-3 text-right">Timeout %</th>
                  <th className="px-4 py-3 text-right">p50 Latenz</th>
                  <th className="px-4 py-3 text-right">Kosten (je 100h)</th>
                </>
              ) : (
                <>
                  <th className="px-4 py-3 text-right">Elo Rating</th>
                  <th className="px-4 py-3 text-right">SNG Pts (Ø)</th>
                  <th className="px-4 py-3 text-right">Win %</th>
                  <th className="px-4 py-3 text-right">Ø Platz</th>
                  <th className="px-4 py-3 text-right">Units/100h</th>
                  <th className="px-4 py-3 text-right">Match Opt %</th>
                  <th className="px-4 py-3 text-right">Valid 1st %</th>
                  <th className="px-4 py-3 text-right">Timeout %</th>
                  <th className="px-4 py-3 text-right">p50 Latenz</th>
                  <th className="px-4 py-3 text-right">Kosten</th>
                </>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/70">
            {rows.map((m, idx) => {
              const agg = m as AggregatedModelMetrics;
              return (
                <tr key={agg.canonicalKey ?? m.contestantId} className="hover:bg-slate-800/35 transition">
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-lg border text-xs font-bold ${
                        MEDAL_STYLES[idx] ?? 'border-slate-700 bg-slate-800 text-slate-400'
                      }`}
                    >
                      {idx + 1}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-white">{m.name}</span>
                      <HarnessBadge harness={m.harness} type={m.type} />
                    </div>
                    <div className="text-xs font-mono text-slate-400">{m.model}</div>
                  </td>
                  {showRunsColumn && (
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-300">
                      <span className="font-bold text-white">{agg.runsCount ?? 1}</span>R /{' '}
                      <span>{m.gamesPlayed}</span>T
                    </td>
                  )}

                  {isCash ? (
                    <>
                      <td className="px-4 py-3 text-right font-mono text-base font-bold">
                        <span className={m.netUnitsPer100Hands >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                          {m.netUnitsPer100Hands >= 0 ? '+' : ''}
                          {m.netUnitsPer100Hands.toFixed(1)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold">
                        <span className={m.totalNetChips >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                          {m.totalNetChips >= 0 ? `+${m.totalNetChips}` : m.totalNetChips}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-200">{m.handsPlayed}</td>
                      <td className="px-4 py-3 text-right font-mono text-sky-300 font-semibold">
                        {m.matchingOptimalityPct.toFixed(1)}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-200">
                        {m.doubleWinRate.toFixed(1)}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span className={m.firstTryValidRate >= 95 ? 'text-emerald-400' : 'text-amber-300'}>
                          {m.firstTryValidRate.toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span className={(m.timeoutRate ?? 0) === 0 ? 'text-slate-400' : 'text-rose-400 font-semibold'}>
                          {(m.timeoutRate ?? 0).toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">{m.p50LatencyMs} ms</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">
                        <div>${m.totalCostUsd.toFixed(4)}</div>
                        <div className="text-[10px] text-slate-500">${m.costPer100HandsUsd.toFixed(2)}/100h</div>
                      </td>
                    </>
                  ) : (
                    <>
                      <td className="px-4 py-3 text-right font-mono font-bold text-amber-300">{m.rating}</td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span className="font-semibold text-white">{m.totalSngPoints}</span>
                        <span className="text-xs text-slate-400"> ({m.avgSngPoints.toFixed(2)})</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-emerald-300 font-semibold">
                        {(m.winRate * 100).toFixed(1)}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-200">{m.avgPlacement.toFixed(2)}</td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span
                          className={
                            m.netUnitsPer100Hands >= 0
                              ? 'text-emerald-400 font-semibold'
                              : 'text-rose-400 font-semibold'
                          }
                        >
                          {m.netUnitsPer100Hands >= 0 ? '+' : ''}
                          {m.netUnitsPer100Hands.toFixed(1)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-sky-300 font-semibold">
                        {m.matchingOptimalityPct.toFixed(1)}%
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span className={m.firstTryValidRate >= 95 ? 'text-emerald-400' : 'text-amber-300'}>
                          {m.firstTryValidRate.toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono">
                        <span className={(m.timeoutRate ?? 0) === 0 ? 'text-slate-400' : 'text-rose-400 font-semibold'}>
                          {(m.timeoutRate ?? 0).toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">{m.p50LatencyMs} ms</td>
                      <td className="px-4 py-3 text-right font-mono text-slate-300">${m.totalCostUsd.toFixed(4)}</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

const KpiCard: React.FC<{ icon: React.ReactNode; label: string; value: string; sub: string }> = ({
  icon,
  label,
  value,
  sub,
}) => (
  <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4">
    <div className="flex items-center justify-between">
      <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">{label}</span>
      {icon}
    </div>
    <div className="mt-2 text-lg font-bold text-white truncate">{value}</div>
    <div className="mt-0.5 text-xs text-slate-400 truncate">{sub}</div>
  </div>
);

const StrategyRow: React.FC<{ m: ContestantMetrics }> = ({ m }) => (
  <div className="rounded-xl border border-slate-800/80 bg-slate-950/50 p-3 space-y-2">
    <div className="flex items-center justify-between text-xs gap-2">
      <span className="font-semibold text-slate-100 truncate">{m.name}</span>
      <span className="text-slate-400 font-mono shrink-0">
        Scoops: <strong className="text-amber-300">{m.scoopCount}</strong> · 7-2:{' '}
        <strong className="text-purple-300">{m.won72Count}</strong> · Mystery:{' '}
        <strong className="text-emerald-300">{m.mysteryWinRate.toFixed(0)}%</strong>
      </span>
    </div>
    <div className="grid grid-cols-2 gap-3 text-[11px]">
      <div>
        <div className="flex justify-between text-slate-400 mb-1">
          <span>Matching Optimality</span>
          <span className="font-mono text-sky-300">{m.matchingOptimalityPct.toFixed(1)}%</span>
        </div>
        <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full rounded-full bg-sky-400"
            style={{ width: `${Math.min(100, m.matchingOptimalityPct)}%` }}
          />
        </div>
      </div>
      <div>
        <div className="flex justify-between text-slate-400 mb-1">
          <span>Double Win Rate ({m.doubleCount})</span>
          <span className="font-mono text-emerald-300">{m.doubleWinRate.toFixed(1)}%</span>
        </div>
        <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full rounded-full bg-emerald-400"
            style={{ width: `${Math.min(100, m.doubleWinRate)}%` }}
          />
        </div>
      </div>
    </div>
  </div>
);
