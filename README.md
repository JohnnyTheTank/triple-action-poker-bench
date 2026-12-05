# Triple Action Poker — LLM & Agent Harness Benchmark

A deterministic, **100% REST-API-controllable** Triple Action Poker engine and end-to-end **LLM & Agent Harness benchmark suite**, focused on **5-Player Cash Games** (`handsPerGame >= 10`) alongside a separate **Sit'n'Go Tournament** benchmark — complete with a **Live Arena (SSE)**, **globally aggregated leaderboards**, and an **interactive Hand Replay Arena**.

---

## Screenshots

### 1. Global Cash Game Leaderboard (Cross-Benchmark Aggregation)
Aggregates all completed Cash Game benchmarks by harness, model, and reasoning effort — ranked by **Net Units / 100 Hands (EV)** with Matching Optimality, Double Win Rate, 1st-Try Valid Rate, Shot-Clock Timeouts, p50 Latency, and Cost per 100 Hands:

![Global Cash Game Leaderboard](docs/screenshots/cash-leaderboard.png)

### 2. Interactive Hand Replay Arena & LLM Reasoning Traces
Full 5-seat poker felt replay with a 5-step phase scrubber (`Deal → Selecting → Matching → Betting → Showdown`), auto-play, board multipliers (`DBL ×4`, `MYSTERY ×4/×8`, `SCOOP ×2`), chip progression chart, payout breakdown, and full **LLM Reasoning Inspector**:

![Hand Replay Arena with Scoop Showdown and LLM Reasoning Traces](docs/screenshots/hand-replay-arena.png)

### 3. Separate Sit'n'Go Tournament Benchmark
Dedicated tournament aggregation featuring cross-run Multiplayer Elo, SNG points (`4/2/1`), Win Rate, Average Placement, per-run drilldown, and Triple Action strategy diagnostics:

![Global Sit'n'Go Leaderboard](docs/screenshots/sng-leaderboard.png)

---

## Agent Harness Architecture

Instead of routing every model through raw HTTP completions, models run inside their **native Agent Harness** via a pluggable `HarnessRegistry`:

| Harness ID | CLI Binary | Default Routing | Notes |
| --- | --- | --- | --- |
| `claude-code` | `claude` | `anthropic/*`, `claude-*` | Headless `claude -p --output-format json --effort <level> --safe-mode` |
| `antigravity` | `agy` | `google/*`, `gemini-*` | Headless `agy -p --output-format json --effort <level>` |
| `opencode` | `opencode` | **Default fallback for all other models** (OpenAI, Open-Source, etc.) | Headless `opencode run --model openrouter/<model> --variant <level> --format json` |
| `codex` *(ready)* | `codex` | Explicit `harness: "codex"` | Headless `codex exec --model <model> -c model_reasoning_effort=<level> --json` |
| `openrouter` *(legacy/ref)* | HTTP API | Explicit `type: "openrouter"` or `harness: "openrouter"` | Direct OpenRouter completions for baseline comparison & backward compatibility |

### Seat Isolation, Shot-Clock & Extensibility
- **Per-Seat Isolated Workspaces:** Every seat executes inside its own fresh empty temp directory (`/tmp/tap-bench-seats/...`) that is deleted on game exit, preventing agents from reading repo code, saved runs, seeds, or sibling players.
- **Configurable Tool Policy (`toolPolicy`):** Defaults to `"none"` (coding tools disabled for fast, fair, pure-poker benchmarking) and can be switched to `"sandboxed"` per config or CLI flag (`--tool-policy sandboxed`).
- **Configurable Session Lifecycle (`sessionMode`):** Defaults to `"stateless"` (fresh single-turn call with compact `memoryHands` history) or `"per_game"` (resumes the same harness session across hands in a game via `--resume`/`--session`).
- **Hard Process-Group Timeout Kill:** Each subprocess runs in its own detached process group (`PGID`). On shot-clock expiry, the entire process group receives `SIGTERM` followed by `SIGKILL` — preventing hung CLIs from stalling a table.
- **Pluggable Registry:** Adding a new harness (e.g., `cursor-agent`, `gemini-cli`, `aider`, or a custom wrapper) only requires implementing the `AgentHarness` interface in `packages/benchmark/src/harnesses/` and calling `registry.register(customHarness)`.

### Preflight Check (`doctor`)
Verify installed harness CLIs, binary paths, versions, and environment setup before running a benchmark:

```bash
# Check all registered harnesses
pnpm bench -- doctor

# Check only harnesses required by a specific benchmark config
pnpm bench -- doctor --config configs/5p-cash-frontier-harness.json
```

Custom binary paths can be configured via `.env` (`HARNESS_CLAUDE_CODE_BIN`, `HARNESS_ANTIGRAVITY_BIN`, `HARNESS_OPENCODE_BIN`, `HARNESS_CODEX_BIN`) or per contestant via `binaryPath`.

---

## Saved Benchmark Results (`runs/`)

### Agent Harness Benchmarks (5-Player Cash Normal, 10 Hands/Table)

#### Frontier Harnesses (`Claude Code` + `Antigravity` + `OpenCode` vs. Anchor, Shot Clock `60s/75s/60s`)
| # | Model | Harness | Units/100h (EV) | Net Chips | Match Opt % | Double Win % | Valid 1st % | Timeout % | Cost |
| -: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | **GPT-6.2 Astra (High)** (`openai/gpt-6.2-astra`) | `opencode` | **+750.0** | +75 | 85.8% | 50.0% | 100.0% | 0.0% | \$1.4676 |
| 2 | **Claude Opus 5.5 (High)** (`anthropic/claude-opus-5.5`) | `claude-code` | **+360.0** | +36 | 81.2% | 57.1% | 100.0% | 0.0% | \$0.7977 |
| 3 | **Gemini 4 Neon (High)** (`google/gemini-4-neon`) | `antigravity` | **+40.0** | +4 | 83.6% | 50.0% | 70.0% | 30.0% | \$0.0000 |
| 4 | **Heuristic MC Anchor** (`heuristic_bot`) | `heuristic_bot` | **-270.0** | -27 | 88.8% | 37.5% | 100.0% | 0.0% | \$0.0000 |
| 5 | **Claude Fable 5.2 (High)** (`anthropic/claude-fable-5.2`) | `claude-code` | **-880.0** | -88 | 86.2% | 22.2% | 100.0% | 0.0% | \$1.8340 |

#### Gemini 4 Suite vs. Baseline (`Antigravity` `agy` Harness, Shot Clock `90s/90s/75s`)
| # | Model | Harness | Units/100h (EV) | Net Chips | Match Opt % | Double Win % | Valid 1st % | Timeout % | Cost |
| -: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | **Gemini 4 Neon (High)** (`google/gemini-4-neon`) | `antigravity` | **+340.0** | +34 | 68.1% | 66.7% | 90.0% | 10.0% | \$0.0000 |
| 2 | **Gemini 4 Neon (Medium)** (`google/gemini-4-neon`) | `antigravity` | **+320.0** | +32 | 71.4% | 50.0% | 100.0% | 0.0% | \$0.0000 |
| 3 | **Gemini 4 Hydrogen (High)** (`google/gemini-4-hydrogen`) | `antigravity` | **+220.0** | +22 | 72.3% | 50.0% | 100.0% | 0.0% | \$0.0000 |
| 4 | **Heuristic MC Anchor** (`heuristic_bot`) | `heuristic_bot` | **-60.0** | -6 | 74.9% | 50.0% | 100.0% | 0.0% | \$0.0000 |
| 5 | **Gemini 4 Carbon (High)** (`google/gemini-4-carbon`) | `antigravity` | **-820.0** | -82 | 55.0% | 0.0% | 36.7% | 63.3% | \$0.0000 |

### OpenRouter Direct Baseline (`runs/`)

Completed OpenRouter Direct baseline runs (**4 Cash benchmarks / 40 hands / 10 models** + **1 Frontier Sit'n'Go / 11 hands**):

### Cash Game (5-Player Normal, 10 Hands/Table)
| # | Model | Runs / Tables | Units/100h (EV) | Net Chips | Match Opt % | Valid 1st % | Timeout % | p50 Latency | Cost |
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

## Core Features

- **Exact Triple Action Poker Rule Parity:**
  - 2–5 players, 7 hole cards → 3 locked 2-card pocket hands + 1 discard (`SELECTING`), 3 boards dealt 2/3/4 → 5/5/5 (`MATCHING`), sequential `BETTING` with board-wide doubles (`2^nonFoldedDoublers`), `7-2` bonus (`×2`), `Scoop` bonus (`×2` + Mystery Board next hand), Mystery Board (`×4` Normal / `×8` Nosebleed, no fold/double), exact fold liability (`base × scoop × 7-2`), Sit'n'Go escalation & acceleration thresholds.
  - Seedable PRNG (`SeededRng`) for 100% reproducible deals & **Duplicate Deals** (seat rotations on identical deal seeds for variance reduction).
- **100% API-Controllable:**
  - Fastify REST API with OpenAPI 3.1 Swagger docs (`/docs`), strict token isolation (`adminToken` / `playerToken`), explicit `legalActions` payloads, and structured `400` error codes.
- **Per-Benchmark Shot-Clock Timeouts:**
  - Every benchmark config specifies its own `timeoutsMs` (`SELECTING`, `MATCHING`, `BETTING`) and `handsPerGame` (Cash enforces `>= 10` hands).
  - Hard deadline enforcement with transparent remaining-time hints in prompts and automatic fallback + `Timeout %` tracking.
- **Live Arena & Persistent Replays:**
  - The runner auto-detects a local API server (`127.0.0.1:4500`) and streams every action, live countdown shot-clock, TV Cam hole cards, and reasoning trace over SSE to the Web UI.
  - Every run is saved persistently under `runs/<runId>/` (`summary.json`, `report.md`, `leaderboard.csv`, `games/game-XXXX.json`, `traces.jsonl`, `bench.db`).

---

## Monorepo Architecture (pnpm)

| Package | Description |
| --- | --- |
| `packages/engine` | Pure deterministic game engine (0 I/O), `HandEvaluator`, rule validation, hidden-info views, `RandomBot` & Monte-Carlo `HeuristicBot` |
| `packages/api` | Fastify REST API (`/api/v1/...`), live SSE streaming, global cross-run leaderboard aggregation (`/api/v1/leaderboard` with `?harness=` filter), demo endpoints & `TripleActionApiClient` |
| `packages/benchmark` | Pluggable `HarnessRegistry` (`ClaudeCodeHarness`, `AntigravityHarness`, `OpenCodeHarness`, `CodexHarness`, `OpenRouterDirectHarness`), isolated process runner, retry-feedback agent with shot-clock, duplicate-deal scheduler, SQLite/JSONL store, analytics & CLI (`doctor`, `run`, `resume`, `report`) |
| `packages/web` | Widescreen React 19 + Tailwind v4 Web UI with **Cash Benchmark**, **Sit'n'Go Benchmark**, **Harness Badges & Filters**, **Live Arena (SSE + TV Cam)**, and **Hand Replay Arena** |

---

## Quickstart

```bash
# 1. Install dependencies & build all 4 packages
pnpm install
pnpm build

# 2. Run the full test suite (Engine + API + Benchmark + Harnesses)
pnpm test

# 3. Check local harness CLI availability
pnpm bench -- doctor

# 4. Start API server (port 4500) + Web UI (port 5175)
pnpm dev
```

Open in your browser:
- **Web UI:** `http://localhost:5175`
- **OpenAPI Swagger Docs:** `http://localhost:4500/docs`

---

## Running Benchmarks

Copy `.env.example` to `.env` and configure `OPENROUTER_API_KEY` (required for OpenCode `openrouter/*` models and legacy OpenRouter Direct presets):

```bash
cp .env.example .env
```

### Agent Harness Benchmarks (Recommended)

```bash
# Frontier Cash Quick (10 hands: Claude Code + Antigravity + OpenCode + Anchor)
pnpm bench -- run --config configs/5p-cash-frontier-harness-single.json

# Frontier Cash Duplicate (15 hands × 5 seat rotations = 75 hands/model)
pnpm bench -- run --config configs/5p-cash-frontier-harness.json

# Top 5 Open-Source High via OpenCode (15 hands × 5 rotations, 75s/90s/75s shot clock)
pnpm bench -- run --config configs/5p-cash-opensource-harness.json

# Frontier Sit'n'Go via Native Harnesses (5 duplicate tournaments)
pnpm bench -- run --config configs/5p-sng-frontier-harness.json
```

### Legacy OpenRouter Direct & Free Local Smoke Benchmarks

```bash
# Free local Cash smoke benchmark (10 hands × 5 rotations, no API key needed)
pnpm bench:smoke

# OpenRouter Direct Cash presets
pnpm bench -- run --config configs/5p-cash-frontier-single.json
pnpm bench -- run --config configs/5p-cash-opensource-single.json

# OpenRouter Direct Sit'n'Go presets
pnpm bench -- run --config configs/5p-sng-openrouter-single.json
pnpm bench -- run --config configs/5p-sng-opensource-single.json
```

### Useful CLI Flags

```bash
# Override hand count, shot clock, tool policy, or session mode at runtime:
pnpm bench -- run --config configs/5p-cash-frontier-harness-single.json \
  --hands 20 --timeout-ms 45000 --tool-policy none --session-mode stateless

# Phase-specific shot-clock timeouts:
pnpm bench -- run --config configs/5p-cash-opensource-harness.json \
  --selecting-timeout-ms 60000 --matching-timeout-ms 90000 --betting-timeout-ms 60000

# Resume an interrupted run or print its Markdown report:
pnpm bench -- resume --run-id <run-id>
pnpm bench -- report --run-id <run-id>
```

---

## Controlling Games Directly via REST API

Any external agent or script (Python, TypeScript, cURL) can play complete games over HTTP:

```bash
# 1. Create a 5-player Cash Game (10 hands)
curl -X POST http://127.0.0.1:4500/api/v1/games \
  -H "Content-Type: application/json" \
  -d '{"mode":"CASH","variant":"normal","maxPlayers":5,"startingChips":500,"maxHands":10,"seed":"api-demo-1","autoAdvanceHand":true}'

# 2. Seat a player (returns playerId + scoped playerToken)
curl -X POST http://127.0.0.1:4500/api/v1/games/<GAME_ID>/players \
  -H "Content-Type: application/json" \
  -H "x-admin-token: <ADMIN_TOKEN>" \
  -d '{"name":"Agent-A","kind":"api"}'

# 3. Start the game
curl -X POST http://127.0.0.1:4500/api/v1/games/<GAME_ID>/start \
  -H "Content-Type: application/json" \
  -H "x-admin-token: <ADMIN_TOKEN>" \
  -d '{}'

# 4. Poll private player view + legalActions (strictly filtered for hidden info)
curl http://127.0.0.1:4500/api/v1/games/<GAME_ID>/players/<PLAYER_ID>/state \
  -H "x-player-token: <PLAYER_TOKEN>"

# 5. Submit an action (SELECT_HANDS | MATCH_BOARD | BET | NEXT_HAND)
curl -X POST http://127.0.0.1:4500/api/v1/games/<GAME_ID>/players/<PLAYER_ID>/actions \
  -H "Content-Type: application/json" \
  -H "x-player-token: <PLAYER_TOKEN>" \
  -d '{"type":"BET","doubles":[0],"fold":null}'
```

Additional endpoints:
- `GET /api/v1/games/:gameId/events` — Live SSE stream (`live_state`, `thinking`, `trace`, `game_event`)
- `GET /api/v1/leaderboard?mode=CASH|SIT_N_GO&variant=ALL|normal|nosebleed&harness=ALL|claude-code|antigravity|opencode|codex|openrouter&includeMock=false` — Global leaderboard aggregation
- `GET /api/v1/runs`, `GET /api/v1/runs/:runId`, `DELETE /api/v1/runs/:runId` — Saved benchmark runs
- `POST /api/v1/games/demo-cash` & `POST /api/v1/games/demo-sng` — Instant demo games for the Replay UI
