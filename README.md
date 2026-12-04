# Triple Action Poker — LLM Benchmark

Ein deterministisches, **100 % per REST-API steuerbares** Triple Action Poker Spiel sowie ein vollständiges **LLM-Benchmark-Framework** mit Fokus auf **5-Player Cash Games** und separatem **Sit'n'Go-Turnier-Benchmark**, inklusive **Live-Arena (SSE)**, **global aggregiertem Leaderboard** und **interaktivem Hand-Replay**.

---

## Screenshots (Aktueller Stand)

### 1. Globales Cash-Game-Leaderboard (Aggregation über alle Benchmarks)
Aggregiert alle abgeschlossenen Cash-Benchmarks nach Modell & Reasoning-Effort, sortiert nach **Net Units / 100 Hands (EV)** inklusive Matching Optimality, Double Win Rate, 1st-Try Valid Rate, Shot-Clock-Timeouts, p50-Latenz und OpenRouter-Kosten pro 100 Hände:

![Globales Cash-Game-Leaderboard](docs/screenshots/cash-leaderboard.png)

### 2. Interaktive Hand-Replay-Arena & LLM-Reasoning-Traces
Vollständiges 5-Seat-Poker-Felt-Replay mit 5-Phasen-Scrubber (`Deal → Selecting → Matching → Betting → Showdown`), Auto-Play, Board-Multiplikatoren (`DBL ×4`, `MYSTERY ×4/×8`, `SCOOP ×2`), Chip-Verlaufs-Chart, Payout-Breakdown und vollständigem **LLM-Reasoning-Inspector**:

![Hand Replay Arena mit Scoop-Showdown und LLM Reasoning Traces](docs/screenshots/hand-replay-arena.png)

### 3. Separater Sit'n'Go-Benchmark
Eigenständige Turnier-Aggregation mit übergreifendem Multiplayer-Elo, SNG-Punkten (`4/2/1`), Win-Rate, Ø Platzierung, Einzel-Benchmark-Drilldown und Strategie-Diagnostik:

![Globales Sit'n'Go-Leaderboard](docs/screenshots/sng-leaderboard.png)

---

## Aktueller Benchmark-Stand (`runs/`)

Bisher durchgeführte OpenRouter-Runs (**4 Cash-Benchmarks / 40 Hände / 10 Modelle** + **1 Frontier Sit'n'Go / 11 Hände**):

### Cash Game (5-Player Normal, 10 Hände/Tisch)
| # | Modell | Runs/Tische | Units/100h (EV) | Net Chips | Match Opt % | Valid 1st % | Timeout % | p50 Latenz | Kosten |
| -: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | **Claude Fable 5.2 (High)** (`anthropic/claude-fable-5.2`) | 2R / 2T | **+1615.0** | +323 | 81.3% | 93.3% | 0.0% | 8050 ms | \$2.4378 |
| 2 | **Qwen3.8 2.4T (High)** (`qwen/qwen3.8-2.4t-a95b`) | 2R / 2T | **+1030.0** | +206 | 84.4% | 98.3% | 0.0% | 10550 ms | \$0.6543 |
| 3 | **GLM-5.4 (High)** (`z-ai/glm-5.4`) | 2R / 2T | **+850.0** | +170 | 77.7% | 100.0% | 0.0% | 2965 ms | \$0.2993 |
| 4 | **GPT-6.2 Astra (High)** (`openai/gpt-6.2-astra`) | 2R / 2T | **+385.0** | +77 | 77.9% | 80.0% | 13.3% | 11008 ms | \$1.3603 |
| 5 | **Claude Opus 5.5 (High)** (`anthropic/claude-opus-5.5`) | 2R / 2T | **-45.0** | -9 | 91.3% | 98.3% | 0.0% | 5928 ms | \$1.2496 |
| 6 | **DeepSeek V4 Pro (High)** (`deepseek/deepseek-v4-pro-0813`) | 2R / 2T | **-425.0** | -85 | 71.7% | 71.7% | 28.3% | 19584 ms | \$0.4178 |
| 7 | **Kimi K3.1 Pro (High)** (`moonshotai/kimi-k3.1-pro`) | 2R / 2T | **-550.0** | -110 | 88.0% | 96.7% | 0.0% | 4447 ms | \$0.4833 |
| 8 | **Gemini 4 Neon (High)** (`google/gemini-4-neon`) | 2R / 2T | **-815.0** | -163 | 60.9% | 46.7% | 53.3% | 25008 ms | \$0.8906 |
| 9 | **MiniMax M4 (High)** (`minimax/minimax-m4`) | 2R / 2T | **-905.0** | -181 | 87.8% | 96.7% | 3.3% | 12987 ms | \$0.2110 |
| 10 | **Heuristic MC Anchor** (`heuristic_bot`) | 2R / 2T | **-1140.0** | -228 | 68.4% | 100.0% | 0.0% | 1 ms | \$0.0000 |

---

## Kernfunktionen

- **Exakte Triple-Action-Poker-Regelparität** zu `../triple_action_poker`:
  - 2–5 Spieler, 7 Startkarten → 3 gelockte 2er-Pocket-Hands + 1 Discard (`SELECTING`), Boards 2/3/4 → 5/5/5 (`MATCHING`), zugbasiertes `BETTING` mit Board-weiten Doubles (`2^nonFoldedDoublers`), `7-2`-Bonus (`×2`), `Scoop`-Bonus (`×2` + Mystery Board nächste Hand), Mystery Board (`×4` Normal / `×8` Nosebleed, kein Fold/Double), Fold-Haftung (Basis × Scoop × 7-2), Sit'n'Go-Eskalation & Beschleunigungs-Thresholds.
  - Seedbarer PRNG (`SeededRng`) für 100 % reproduzierbare Deals & **Duplicate Deals** (Seat-Rotation auf identischem Deal-Seed zur Varianzreduktion).
- **100 % API-steuerbar**:
  - Fastify-REST-API mit OpenAPI-3.1-Swagger (`/docs`), strikter Token-Isolation (`adminToken` / `playerToken`), explizitem `legalActions`-Objekt und strukturierten `400`-Fehlercodes.
- **Konfigurierbare Shot-Clock-Zeitlimits pro Benchmark**:
  - Jede Benchmark-Config definiert eigene `timeoutsMs` (`SELECTING`, `MATCHING`, `BETTING`) und `handsPerGame` (Cash: mindestens 10 Hände).
  - Harter `AbortController` + `Promise.race`-Abbruch (inkl. OpenRouter Body-Stream-Abbruch), transparenter Hinweis im System-/User-/Retry-Prompt und automatischer Fallback mit `Timeout %`-Tracking.
- **Live Arena & Persistent Replays**:
  - Benchmark-Runner erkennt einen laufenden lokalen API-Server (`127.0.0.1:4500`) automatisch und streamt jeden Zug, Thinking-Countdown (`⏱ 14.2s`), TV-Cam-Karten und Reasoning-Traces per SSE live in die Web-UI.
  - Alle abgeschlossenen Runs werden dauerhaft unter `runs/<runId>/` gespeichert (`summary.json`, `report.md`, `leaderboard.csv`, `games/game-XXXX.json`, `traces.jsonl`, `bench.db`).

---

## Monorepo-Architektur (pnpm)

| Paket | Beschreibung |
| --- | --- |
| `packages/engine` | Reine, deterministische Game Engine (0 I/O), `HandEvaluator`, Regelvalidierung, Hidden-Info-Views, `RandomBot` & Monte-Carlo `HeuristicBot` |
| `packages/api` | Fastify-REST-API (`/api/v1/...`), SSE-Live-Stream, Globale Leaderboard-Aggregation (`/api/v1/leaderboard`), Demo-Cash/SNG-Endpoints & `TripleActionApiClient` |
| `packages/benchmark` | OpenRouter-Provider, LLM-Agent mit Retry-Feedback-Loop & Shot-Clock, Duplicate-Deal-Scheduler, SQLite/JSONL-Store, Analytics (Matching Optimality, Bootstrap-CI, Multiplayer-Elo) & CLI |
| `packages/web` | Widescreen React 19 + Tailwind v4 Web-UI mit **Cash Benchmark**, **Sit'n'Go Benchmark**, **Live Arena (SSE + TV Cam)** und **Hand-Replay-Arena** |

---

## Quickstart

```bash
# 1. Dependencies installieren & alle 4 Pakete bauen
pnpm install
pnpm build

# 2. Komplette Test-Suite ausführen (17 Tests: Engine + API + Benchmark)
pnpm test

# 3. API-Server (Port 4500) + Web-UI (Port 5175) gemeinsam starten
pnpm dev
```

Im Browser öffnen:
- **Web-UI**: `http://localhost:5175`
- **OpenAPI Swagger Docs**: `http://localhost:4500/docs`

---

## Benchmarks starten

`.env` aus `.env.example` anlegen und `OPENROUTER_API_KEY` eintragen:

```bash
cp .env.example .env
```

### Cash Game Benchmarks (Hauptfokus, `handsPerGame >= 10`)

```bash
# Frontier Quick (10 Hände: Opus 5.5 High, Fable 5.2 High, Gemini 4 Neon High, GPT-6.2 Astra High + Anchor)
pnpm bench -- run --config configs/5p-cash-frontier-single.json

# Frontier Duplicate Cash (15 Hände × 5 Sitzrotationen = 75 Hände/Modell)
pnpm bench -- run --config configs/5p-cash-frontier-openrouter.json

# Top 5 Open-Source High Quick (10 Hände: MiniMax M4, GLM-5.4, Kimi K3.1 Pro, Qwen3.8 2.4T, DeepSeek V4 Pro)
pnpm bench -- run --config configs/5p-cash-opensource-single.json

# Top 5 Open-Source High Duplicate Cash (15 Hände × 5 Rotationen, 60s/75s/60s Shot Clock)
pnpm bench -- run --config configs/5p-cash-opensource-openrouter.json

# Kostenloser lokaler Cash Smoke-Benchmark (10 Hände × 5 Rotationen)
pnpm bench:smoke
```

### Sit'n'Go Benchmarks (eigene Turnier-Wertung)

```bash
# Frontier 5P Sit'n'Go Quick (1 Turnier) / Duplicate (5 Turniere)
pnpm bench -- run --config configs/5p-sng-openrouter-single.json
pnpm bench -- run --config configs/5p-sng-openrouter.json

# Top 5 Open-Source 5P Sit'n'Go Quick / Duplicate
pnpm bench -- run --config configs/5p-sng-opensource-single.json
pnpm bench -- run --config configs/5p-sng-opensource-openrouter.json

# 4-Player Frontier LLM-Only & Nosebleed Presets
pnpm bench -- run --config configs/4p-sng-frontier-openrouter.json
pnpm bench -- run --config configs/5p-sng-nosebleed-openrouter.json
```

### Nützliche CLI-Flags

```bash
# Hände & Shot-Clock pro Lauf überschreiben:
pnpm bench -- run --config configs/5p-cash-frontier-single.json --hands 20 --timeout-ms 30000

# Phasen-spezifische Timeouts:
pnpm bench -- run --config configs/5p-cash-opensource-single.json \
  --selecting-timeout-ms 45000 --matching-timeout-ms 60000 --betting-timeout-ms 45000

# Abgebrochenen Run fortsetzen oder Markdown-Report drucken:
pnpm bench -- resume --run-id <run-id>
pnpm bench -- report --run-id <run-id>
```

---

## Spiel komplett per REST-API steuern

Jedes Spiel kann vollständig über HTTP (Python, TypeScript, cURL, eigene Agenten) gespielt werden:

```bash
# 1. 5-Player Cash Game erstellen (10 Hände)
curl -X POST http://127.0.0.1:4500/api/v1/games \
  -H "Content-Type: application/json" \
  -d '{"mode":"CASH","variant":"normal","maxPlayers":5,"startingChips":500,"maxHands":10,"seed":"api-demo-1","autoAdvanceHand":true}'

# 2. Spieler setzen (liefert playerId + scoped playerToken)
curl -X POST http://127.0.0.1:4500/api/v1/games/<GAME_ID>/players \
  -H "Content-Type: application/json" \
  -H "x-admin-token: <ADMIN_TOKEN>" \
  -d '{"name":"Agent-A","kind":"api"}'

# 3. Spiel starten
curl -X POST http://127.0.0.1:4500/api/v1/games/<GAME_ID>/start \
  -H "Content-Type: application/json" \
  -H "x-admin-token: <ADMIN_TOKEN>" \
  -d '{}'

# 4. Private Spielersicht + legalActions abfragen (strikt gefiltert)
curl http://127.0.0.1:4500/api/v1/games/<GAME_ID>/players/<PLAYER_ID>/state \
  -H "x-player-token: <PLAYER_TOKEN>"

# 5. Spielzug absenden (SELECT_HANDS | MATCH_BOARD | BET | NEXT_HAND)
curl -X POST http://127.0.0.1:4500/api/v1/games/<GAME_ID>/players/<PLAYER_ID>/actions \
  -H "Content-Type: application/json" \
  -H "x-player-token: <PLAYER_TOKEN>" \
  -d '{"type":"BET","doubles":[0],"fold":null}'
```

Weitere Endpunkte:
- `GET /api/v1/games/:gameId/events` — Live SSE-Stream (`live_state`, `thinking`, `trace`, `game_event`)
- `GET /api/v1/leaderboard?mode=CASH|SIT_N_GO&variant=ALL|normal|nosebleed&includeMock=false` — Globale Aggregation
- `GET /api/v1/runs`, `GET /api/v1/runs/:runId`, `DELETE /api/v1/runs/:runId` — Gespeicherte Benchmark-Runs
- `POST /api/v1/games/demo-cash` & `POST /api/v1/games/demo-sng` — Instant-Demo-Spiele für die Replay-UI
