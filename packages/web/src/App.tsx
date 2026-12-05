import React, { useCallback, useEffect, useState } from 'react';
import { Banknote, BookOpen, Radio, RefreshCw, Spade, Trophy } from 'lucide-react';
import {
  deleteRun,
  fetchGlobalLeaderboard,
  fetchHealth,
  fetchLiveGames,
  fetchRunGame,
  fetchRuns,
  fetchRunSummary,
  launchDemoCash,
  launchDemoSng,
} from './api';
import { LeaderboardView, type LeaderboardFilters } from './components/LeaderboardView';
import { LiveArenaView } from './components/LiveArenaView';
import { ReplayArena } from './components/ReplayArena';
import type {
  GlobalLeaderboardData,
  LiveGameSummary,
  ReplayGameData,
  RunListEntry,
  RunSummary,
} from './types';

type TopTab = 'cash' | 'sng' | 'live';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TopTab>('cash');
  const [apiHealthy, setApiHealthy] = useState<boolean | null>(null);
  const [liveGames, setLiveGames] = useState<LiveGameSummary[]>([]);
  const [globalData, setGlobalData] = useState<GlobalLeaderboardData | null>(null);
  const [filters, setFilters] = useState<LeaderboardFilters>({
    includeMock: false,
    variant: 'ALL',
    harness: 'ALL',
  });
  const [runs, setRuns] = useState<RunListEntry[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [runSummary, setRunSummary] = useState<RunSummary | null>(null);
  const [activeReplay, setActiveReplay] = useState<ReplayGameData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const currentBenchmarkMode: 'CASH' | 'SIT_N_GO' = activeTab === 'sng' ? 'SIT_N_GO' : 'CASH';

  const loadOverview = useCallback(
    async (
      mode: 'CASH' | 'SIT_N_GO',
      activeFilters: LeaderboardFilters,
      keepRunId: string | null,
    ) => {
      setLoading(true);
      setError(null);
      try {
        await fetchHealth();
        setApiHealthy(true);
        const [globalRes, list, games] = await Promise.all([
          fetchGlobalLeaderboard({ ...activeFilters, mode }),
          fetchRuns(),
          fetchLiveGames(),
        ]);
        setGlobalData(globalRes);
        setRuns(list);
        setLiveGames(games);
        if (keepRunId && list.some((r) => r.runId === keepRunId && r.mode === mode)) {
          const summary = await fetchRunSummary(keepRunId);
          setRunSummary(summary);
        } else {
          setSelectedRunId(null);
          setRunSummary(null);
        }
      } catch (err) {
        setApiHealthy(false);
        setError(err instanceof Error ? err.message : 'Verbindung zum API-Server fehlgeschlagen');
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadOverview('CASH', filters, null);
  }, []);

  // Poll live games list every 2s so newly started benchmarks show up automatically
  useEffect(() => {
    const timer = setInterval(() => {
      void fetchLiveGames()
        .then((games) => {
          setLiveGames(games);
          setApiHealthy(true);
        })
        .catch(() => {});
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  const runningLiveCount = liveGames.filter((g) => g.phase !== 'ENDED').length;

  const handleSwitchTab = (tab: TopTab) => {
    setActiveReplay(null);
    setActiveTab(tab);
    setSelectedRunId(null);
    setRunSummary(null);
    if (tab === 'cash') {
      void loadOverview('CASH', filters, null);
    } else if (tab === 'sng') {
      void loadOverview('SIT_N_GO', filters, null);
    }
  };

  const handleChangeFilters = async (next: LeaderboardFilters) => {
    setFilters(next);
    await loadOverview(currentBenchmarkMode, next, selectedRunId);
  };

  const handleSelectRun = async (runId: string | null) => {
    setSelectedRunId(runId);
    if (!runId) {
      setRunSummary(null);
      await loadOverview(currentBenchmarkMode, filters, null);
      return;
    }
    setLoading(true);
    try {
      const summary = await fetchRunSummary(runId);
      setRunSummary(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Laden des Runs');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    setLoading(true);
    try {
      await deleteRun(runId);
      const nextSelected = selectedRunId === runId ? null : selectedRunId;
      setSelectedRunId(nextSelected);
      await loadOverview(currentBenchmarkMode, filters, nextSelected);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Löschen des Runs');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenGameReplay = async (runId: string, gameIndex: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchRunGame(runId, gameIndex);
      setActiveReplay(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Laden des Replays');
    } finally {
      setLoading(false);
    }
  };

  const handleLaunchDemo = async (variant: 'normal' | 'nosebleed') => {
    setLoading(true);
    setError(null);
    try {
      const data =
        currentBenchmarkMode === 'CASH'
          ? await launchDemoCash(variant, 10)
          : await launchDemoSng(variant);
      setActiveReplay(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Starten des Demo-Spiels');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur">
        <div className="flex w-full flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 text-slate-950 shadow-lg shadow-emerald-500/20">
              <Spade className="h-5 w-5 fill-current" />
            </div>
            <div>
              <h1 className="text-sm font-extrabold tracking-tight text-white sm:text-base">
                Triple Action Poker <span className="text-emerald-400">LLM Bench</span>
              </h1>
              <p className="text-[11px] text-slate-400">
                Cash Game &amp; Sit&apos;n&apos;Go Arena · Agent Harnesses (Claude Code / Antigravity / OpenCode) · Live SSE
              </p>
            </div>
          </div>

          {/* Center Navigation Tabs */}
          <nav className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1">
            <button
              onClick={() => handleSwitchTab('cash')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                activeTab === 'cash' && !activeReplay
                  ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Banknote className="h-3.5 w-3.5" /> Cash Benchmark
            </button>

            <button
              onClick={() => handleSwitchTab('sng')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                activeTab === 'sng' && !activeReplay
                  ? 'bg-amber-500/20 text-amber-200 border border-amber-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Trophy className="h-3.5 w-3.5" /> Sit&apos;n&apos;Go Benchmark
            </button>

            <button
              onClick={() => handleSwitchTab('live')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-bold transition cursor-pointer ${
                activeTab === 'live' && !activeReplay
                  ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Radio className={`h-3.5 w-3.5 ${runningLiveCount > 0 ? 'text-emerald-400 animate-pulse' : ''}`} />
              Live Arena
              {runningLiveCount > 0 && (
                <span className="rounded-full bg-emerald-400 px-1.5 py-0.2 text-[10px] font-black text-slate-950">
                  {runningLiveCount}
                </span>
              )}
            </button>
          </nav>

          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                apiHealthy === true
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : apiHealthy === false
                    ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                    : 'border-slate-700 bg-slate-800 text-slate-400'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  apiHealthy === true ? 'bg-emerald-400' : apiHealthy === false ? 'bg-rose-400' : 'bg-slate-400'
                }`}
              />
              {apiHealthy === true ? 'API Online' : apiHealthy === false ? 'API Offline' : 'Verbinde…'}
            </span>

            <a
              href="/docs"
              target="_blank"
              rel="noreferrer"
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-emerald-500/50 transition"
            >
              <BookOpen className="h-3.5 w-3.5 text-emerald-400" /> Docs
            </a>

            <button
              onClick={() => void loadOverview(currentBenchmarkMode, filters, selectedRunId)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:border-slate-500 transition cursor-pointer"
              title="Daten neu laden"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="w-full px-4 py-5 sm:px-6 lg:px-8">
        {error && (
          <div className="mb-5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200 flex items-center justify-between">
            <span>{error}</span>
            <span className="text-xs text-rose-300/80">
              API läuft auf Port 4500? Starte mit <code>pnpm dev</code>
            </span>
          </div>
        )}

        {activeReplay ? (
          <ReplayArena game={activeReplay} onBack={() => setActiveReplay(null)} />
        ) : activeTab === 'live' ? (
          <LiveArenaView
            liveGames={liveGames}
            onInspectAsReplay={(data) => setActiveReplay(data)}
          />
        ) : (
          <LeaderboardView
            benchmarkMode={currentBenchmarkMode}
            globalData={globalData}
            filters={filters}
            onChangeFilters={(next) => void handleChangeFilters(next)}
            runs={runs}
            selectedRunId={selectedRunId}
            runSummary={runSummary}
            loading={loading}
            onSelectRun={(id) => void handleSelectRun(id)}
            onDeleteRun={(id) => void handleDeleteRun(id)}
            onOpenGameReplay={(runId, idx) => void handleOpenGameReplay(runId, idx)}
            onLaunchDemo={(variant) => void handleLaunchDemo(variant)}
          />
        )}
      </main>

      <footer className="mt-12 border-t border-slate-900 py-5 text-center text-xs text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <Trophy className="h-3.5 w-3.5 text-emerald-500/70" /> Triple Action Poker LLM Benchmark · Deterministic Seeded Engine · 100% REST-API Controllable
        </span>
      </footer>
    </div>
  );
};
