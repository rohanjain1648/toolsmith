# Toolsmith — Design

**Date:** 2026-11-07
**Event:** Toggle Wars — The Flagsmith Experimentation Hackathon (WeMakeDevs), Nov 26–29 2026
**Primary track:** 01 "Test Something Real" ($2,000). Also covers Track 03 traits (self-hosted, reusable).
**One line:** A/B test what AI agents see. Toolsmith serves your MCP server's tool descriptions
from Flagsmith flags, measures what real agents do with them through Flagsmith Experimentation,
and ships the winning copy with one approved click — no redeploy.

---

## 1. Intent and why

AI agents are now a major class of API users. They reach products through MCP servers, and the
only "UI" an agent ever sees is the server's **tool descriptions**: a few sentences and a JSON
schema per tool. When that copy is vague, agents pass dollars where the API wants cents, invent
order IDs, send `"India"` where the API wants `"IN"`, retry three times, or quietly do the wrong
thing. Nobody sees it. The human sees a confused assistant; the server team sees nothing.

Evidence that this is real and unsolved:

- Hasan et al., *"Model Context Protocol (MCP) Tool Descriptions Are Smelly!"* (arXiv:2602.14878,
  v3 31 May 2026) examined 856 tools across 103 MCP servers: **97.1% of tool descriptions contain at
  least one smell**, 56% fail to state their purpose clearly.
- In the same study, augmenting descriptions improved task success by **a median of 5.85
  percentage points** — but **increased execution steps by 67.46%** and **regressed performance in
  16.67% of cases**, and "no single combination … consistently yields improved performance across
  all domains and models."
- A web search (2026-11-07) found offline MCP eval tools and benchmarks, but no published,
  production A/B test of tool descriptions on live agent traffic.

So "follow best practices" is not an answer: rewrites help on average, cost more steps, and
sometimes hurt. The only way to know for *your* tools, *your* users' models and *your* tasks is to
**experiment on live agent traffic, with guardrails on cost** — which is exactly what feature flags
plus Flagsmith Experimentation are for. Agents are just a new kind of user.

## 2. Hackathon fit

| Judge criterion | How Toolsmith answers it |
|---|---|
| **Use of Flagsmith** — core? do flags/experiments do real work? | A multivariate flag *is* the tool copy (remote config). Every agent session is a Flagsmith identity with traits. `getExperimentFlag` serves the copy and records exposure. Tool-call outcomes and task results are Flagsmith events feeding four experiment metrics. Results come from Flagsmith's Bayesian engine. "Ship the winner" rolls the copy out through the same flag via the API. Runs on self-hosted Flagsmith (Docker) or Cloud. |
| **Impact** — real problem? would a team use it? | Every team shipping an MCP server has this blind spot. `@toolsmith/mcp` is a drop-in wrapper; copy changes need no redeploy; regressions roll back instantly. |
| **Creativity** — new idea or familiar idea somewhere new? | A/B testing is familiar. A/B testing **on AI agents as the users**, with the agent-facing copy as the variant, is new. |
| **Demo video** | Visual: two copies, real agents working live, counters diverging, Flagsmith's chance-to-win crossing 95%, one approved click ships the winner, the next agent sessions get the new copy. |

Track 01 judge hints and where they are met: *a clear question to test* (§6.1), *versions behind a
flag* (§6.2), *a metric from real events* (§6.3 — events come from real LLM agents acting on a real
server), *results you can explain* (dashboard failure-mode breakdown, §5.5).

## 3. Goals, non-goals, anti-goals

**Goals**
1. A reusable library that makes any TypeScript MCP server's tool copy experiment-able with
   Flagsmith in ~10 lines.
2. A real, honest A/B test on a realistic MCP server with real LLM agent traffic, analysed by
   Flagsmith Experimentation, reproducible by anyone from the repo.
3. A live "Mission Control" dashboard that makes the experiment legible in a 3-minute video.
4. Human-approved "ship the winner" through the Flagsmith API.
5. One-command local stack on self-hosted Flagsmith; the same code works with Flagsmith Cloud.

**Non-goals**
- Python/Go MCP servers (TypeScript SDK only for the hackathon).
- Testing tool *names* or schema *types* (copy only: tool descriptions + parameter descriptions;
  the real contract is identical across variants so the experiment isolates copy).
- Multi-tenant SaaS hosting, auth, billing.
- Replacing offline evals — Toolsmith complements them with live traffic.

**Anti-goals (would make this a failure even if it "works")**
- **Simulated results presented as real.** The experiment's events must come from real LLM agents
  (or real MCP clients). Any deterministic test agent is labelled, used only for automated tests
  and plumbing smoke runs, and never feeds the reported experiment.
- A strawman control. The control copy must look like real-world MCP servers ship today
  (terse one-liners), not deliberately broken text.
- A dashboard that disagrees with Flagsmith. Live estimates must use the same maths as
  Flagsmith's engine and be labelled as estimates; Flagsmith's results are the source of truth.
- Shipping changes without a human. The ship action always requires explicit approval.

## 4. Constraints

- Flagsmith Experimentation is **beta**; API surface used is from the open-source repo
  (`api/experimentation/*`, verified 2026-11-07). Isolate all admin calls in one module.
- Experiments require **identified users**, **remote evaluation** (no local evaluation yet), events
  enabled in the SDK (`@flagsmith/nodejs` ≥ 9.1.0; using 9.3.0), and a **warehouse connection** on
  the environment. Self-hosted: `EXPERIMENTATION_ENABLED=true` + "Flagsmith database" warehouse
  (Postgres), events URL = `<api>/api/`.
- Variant values are strings; max **20,000 chars** (`FEATURE_VALUE_LIMIT`). Copy bundles must fit.
- Results: refresh at most once per 5 min; need ≥ 50 identities per arm (and ≥ 5 conversions for
  occurrence metrics) before inference; SRM checked at ≥ 100 identities.
- Exposures dedupe per identity; identities seen in two variants are quarantined.
- No LLM API keys exist on the dev machine today. The runner must support several providers and a
  Claude Code headless mode; the user supplies keys for the real run.
- The hackathon window is Nov 26 08:00 IST → Nov 29 20:00 IST; submission = repo + README + demo
  video.

## 5. System overview

```
                         ┌──────────────────────────── Flagsmith (self-hosted or Cloud) ───────────────┐
                         │  flag  shopdesk_tool_copy  (multivariate: control | guided)                  │
                         │  experiment  "Guided tool copy"  metrics: task_success, tool_error,          │
                         │              tool_call, agent_tokens      Bayesian results ◀── refresh        │
                         └───────▲─────────────────────▲──────────────────────────────▲─────────────────┘
                 getExperimentFlag (exposure)   trackEvent (outcomes)        admin API (results, ship)
                                 │                     │                              │
 ┌──────────── Agent runner ─────┴──────┐   ┌──────────┴──── ShopDesk server ──────────┴──────────────┐
 │ real LLM agents: Claude / OpenAI-    │   │  /mcp  Streamable HTTP, one Toolsmith server per session │
 │ compatible / Claude Code headless    │──▶│  @toolsmith/mcp: per-session copy, validation, events    │
 │ task suite, blind to variant         │   │  ShopDesk domain: isolated store per session             │
 │ reports completion ─────────────────▶│   │  /api/*  verify task → task_success, live stats, SSE     │
 └──────────────────────────────────────┘   └──────────────────────────┬──────────────────────────────┘
                                                                       │ SSE + REST
                                                         ┌─────────────▼─────────────┐
                                                         │  Mission Control (React)   │
                                                         │  live feed · stats · diff  │
                                                         │  Flagsmith results · Ship  │
                                                         └────────────────────────────┘
```

Monorepo (npm workspaces, TypeScript, ESM, Node 22):

```
packages/mcp        @toolsmith/mcp      the library (§5.1)
packages/stats      @toolsmith/stats    Bayesian maths mirroring Flagsmith's engine (§5.6)
packages/flagsmith-admin                typed client for the Admin + Experimentation API (§7)
apps/shopdesk       demo MCP server + dashboard backend (§5.2)
apps/dashboard      Mission Control UI (§5.5)
apps/runner         real-agent traffic generator (§5.4)
apps/cli            `toolsmith` setup / status / ship (§5.7)
infra/flagsmith     self-hosted Flagsmith compose with experimentation on (§5.8)
```

### 5.1 `@toolsmith/mcp` (library)

Purpose: make tool copy a Flagsmith flag, per agent session, with outcome instrumentation.

```ts
const toolsmith = new Toolsmith({
  flagsmith,                 // a Flagsmith client created with enableEvents: true
  flag: 'shopdesk_tool_copy',
  tools: [defineTool({ name, description, input: zodObject, handler })],
  observer,                  // optional local hook (dashboard feed)
});
// per MCP session
const server = toolsmith.createServer(serverInfo, { identity, traits, context });
await server.connect(transport);
```

Behaviour:
- Builds a low-level MCP `Server` per session (full control of `tools/list`).
- On the session's first `tools/list`: `getExperimentFlag(flag, identity, traits)` → records the
  exposure when the identity is enrolled → parse the flag value as a **copy bundle** → overlay onto
  base tool definitions → cache for the session (an agent never sees two variants).
- Copy bundle format (JSON string in the flag value, ≤ 20k chars):
  `{ "version": 1, "tools": { "<tool>": { "description": "...", "params": { "<param>": "..." } } } }`.
  Partial overlays allowed. Malformed bundle / unknown tools → log + fall back to base copy for
  that part; never crash a session.
- `tools/call`: validate arguments against the **true** zod contract (identical for every variant)
  → run handler → classify outcome `ok | invalid_arguments | rejected | unknown_tool | exception` →
  `trackEvent('tool_call')`, and `trackEvent('tool_error')` for non-ok, both with metadata
  `{ tool, outcome, variant }` → notify observer.
- Identity: chosen by the host app. ShopDesk uses the `x-agent-id` header when present (runner run
  ID, stable across reconnects), else the MCP session ID. Traits: `client_name`, `client_version`
  from `initialize`, plus `agent_model` from `x-agent-model` when present.
- Flagsmith unreachable → serve base copy, variant `fallback`, no exposure; tool calls still work.

### 5.2 ShopDesk (demo MCP server)

A customer-support operations server for an online store. Chosen because its traps are the
classic, real ones agents hit with terse copy:

| Tool | True contract (same for all variants) | Trap |
|---|---|---|
| `find_customer(query)` | name/email substring → `CUS-####` ids | agents skip lookup and pass names |
| `list_orders(customer_id, status?)` | `CUS-####`; status enum | name instead of id; wrong enum |
| `get_order(order_id)` | `ORD-#####` → line items `LI-#` with `unit_price` (minor units) | invented ids |
| `refund_order(order_id, amount, reason, line_id?)` | `amount` = integer **minor units (paise/cents)**; reason ∈ damaged \| not_delivered \| wrong_item \| changed_mind; refundable statuses; ≤ refundable balance | dollars vs cents; free-text reasons; refunding cancelled orders |
| `update_shipping_address(order_id, line1, city, postal_code, country_code)` | only `processing` orders; ISO-3166 alpha-2 | "India" vs "IN"; shipped orders |
| `issue_store_credit(customer_id, amount, expires_on)` | minor units; `YYYY-MM-DD`, future date | date formats; units |
| `escalate_to_human(summary, order_id?)` | for requests tools must not do | refunding instead of escalating |

- Seeded, deterministic store (customers, orders, line items, statuses). **Each MCP session gets
  its own copy** so sessions never interfere.
- Errors are helpful and identical across variants (they are server behaviour, not copy).
- Task suite: ~10 parameterised templates (refund a damaged line item; goodwill partial refund in
  rupees; address change with country name; store credit expiring "end of next month"; refund an
  undelivered order; escalate a cancelled-order refund; …). A task instance = template + seed,
  generated deterministically so the server can **verify the final store state** and emit
  `task_success` only when the exact required mutations happened and nothing harmful did.
- Fixed "today" (2026-11-26, Asia/Kolkata) stated in the task prompt so date tasks are verifiable.

### 5.3 Copy variants

- `control` — "as shipped": one-line tool descriptions and bare parameter descriptions, the style
  most MCP servers ship today (e.g. `refund_order`: "Refund an order."; `amount`: "Refund amount").
- `guided` — rewritten along the six components from the paper (purpose, usage guidelines,
  limitations, parameter explanation, length/completeness, examples): when to use / not use,
  prerequisites ("call `find_customer` first"), units and formats with examples (₹125.50 → 12550),
  allowed values, and recovery hints.
- Stored in the repo as `apps/shopdesk/copy/{control,guided}.json`, pushed to Flagsmith by the CLI.

### 5.4 Agent runner

- `npm run agents -- --sessions 300 --concurrency 6 --models anthropic:claude-haiku-5-5,openai:<model>`
- Providers: **Anthropic** (Messages API tool use; default `claude-haiku-5-5`), **OpenAI-compatible**
  (`/chat/completions` function calling; works with OpenAI, Groq, OpenRouter, Gemini's compatible
  endpoint, Ollama), **Claude Code headless** (`claude -p` with a strict MCP config pointing at
  ShopDesk — a real, unmodified MCP client).
- Per session: new run ID → MCP client with headers `x-agent-id`, `x-agent-model` → agent loop
  (same system prompt for everyone, ≤ 12 turns) → `POST /api/runs/:runId/complete` with task id,
  seed, usage → server verifies and emits events.
- Blind: the runner never reads the variant; tasks are drawn uniformly at random, independent of
  assignment (Flagsmith hashing on identity assigns the variant).
- Backoff on 429/5xx; `--max-sessions`; per-session JSONL log for audit.
- A `scripted` provider exists **only** for tests and plumbing smoke runs; its sessions carry
  `agent_model=scripted` and the README says they are not experiment data.

### 5.5 Mission Control dashboard

Single page, live over SSE:
- Experiment header: name, status, Flagsmith instance, deep link to the Flagsmith experiment page.
- Per-variant scorecards: sessions, task success rate, errors/session, calls/session,
  tokens/session, and a live chance-to-beat-control with lift and 95% interval (labelled "live
  estimate").
- **Flagsmith results** panel (source of truth): as-of time, refresh button with the 5-minute
  throttle, per-metric table (n, value, lift, interval, chance to win), "collecting data" and SRM
  states exactly as Flagsmith reports them.
- Live session feed: session, variant, model, task, tool-call timeline (ok/error dots), verdict.
- Failure modes: top error kinds per tool per variant — the "why" behind the numbers.
- Copy diff: control vs guided for a selected tool.
- **Ship winner**: enabled when Flagsmith's primary-metric chance to win ≥ 95% and no guardrail is
  confidently worse (override possible with a warning). Approval modal shows the stats, the copy
  diff and the exact API calls; nothing runs until the human confirms.

### 5.6 `@toolsmith/stats`

TypeScript port of Flagsmith's `experimentation/stats.py` so live numbers match the official ones:
per-variant `(n, sum, sum_squares)`; lift vs control; delta-method standard error; normal
approximation; 95% interval (z = 1.959963984540054); chance to win = Φ(lift / SE), flipped for
lower-is-better metrics; inference withheld below 50 identities per arm (or 5 conversions for
occurrence); SRM chi-squared p-value. Unit-tested against values computed with the same formulas.

### 5.7 `toolsmith` CLI

- `toolsmith setup` — idempotent: resolve project/environment → ensure warehouse connection →
  create the multivariate flag (control copy as value, `guided` option with key) → create the four
  metrics → create the experiment (100% rollout, 50/50) → start it → write `.toolsmith/state.json`.
- `toolsmith status` — experiment status and latest Flagsmith results in the terminal.
- `toolsmith ship <variant> [--yes]` — same approved action as the dashboard.
- `toolsmith bootstrap-local` — for a fresh self-hosted instance: create admin user, organisation,
  project, environment and an organisation API key; write `.env`.

### 5.8 Self-hosted Flagsmith

`infra/flagsmith/docker-compose.yml` derived from Flagsmith's upstream compose (Postgres + API +
task processor) with `EXPERIMENTATION_ENABLED=true`. `npm run stack:up` starts it; the CLI then
connects the "Flagsmith database" warehouse and configures everything.

## 6. The experiment

### 6.1 Question
"Does rewriting ShopDesk's tool descriptions with explicit purpose, prerequisites, formats and
examples (`guided`) increase the share of support tasks AI agents complete correctly — without
increasing tool calls or token cost?"

### 6.2 Versions behind a flag
Flag `shopdesk_tool_copy` (multivariate). `control` = shipped copy; `guided` = rewritten copy.
Rollout 100% of sessions, split 50/50, bucketed by identity (agent session).

### 6.3 Metrics (Flagsmith)

| Metric | Event (emitted by) | Aggregation | Direction | Expected |
|---|---|---|---|---|
| Task success (primary) | `task_success` (server, after verifying store state) | occurrence | up | increase |
| Tool errors | `tool_error` (library, per failed call) | count | down | decrease |
| Tool calls (guardrail) | `tool_call` (library, per call) | count | down | not_increase |
| Agent tokens (guardrail) | `agent_tokens`, value = tokens (server, from runner usage) | sum | down | not_increase |

The two guardrails encode the paper's warning: better copy can cost more steps and tokens.

### 6.4 Sample size
Baseline success ~60%, detectable uplift ~15 pp → ~170 sessions per arm for 80% power; plan
**300–400 sessions** across a model mix (cheaper/smaller models are where copy matters most).
Rough cost with a Haiku-class model: about $0.01–0.03 per session → under $15 total; free-tier
OpenAI-compatible providers cost nothing.

### 6.5 Honesty rules
Real agents only for the reported result; report whatever Flagsmith says, including "guided lost"
or "inconclusive"; publish the per-session JSONL logs; show model mix and SRM status.

## 7. Flagsmith API surface (verified in the open-source repo, 2026-11-07)

Auth: Admin API `Authorization: Api-Key <organisation key>`; SDK/events `X-Environment-Key`.

| Purpose | Call |
|---|---|
| Warehouse | `GET/POST /api/v1/environments/{env}/warehouse-connections/` — self-hosted body `{"warehouse_type":"postgres","config":{"source":"flagsmith_database"}}` |
| Metrics | `POST /api/v1/environments/{env}/experiment-metrics/` `{name, aggregation, direction, definition:{version:1, event}}` |
| Experiment | `POST /api/v1/environments/{env}/experiments/` `{feature, name, hypothesis, metrics:[{metric, expected_direction}], experiment_rollout:{enabled, rollout_percentage, feature_state_value:{type,value}, multivariate_feature_state_values:[{multivariate_feature_option, percentage_allocation}]}}` |
| Lifecycle | `POST …/experiments/{id}/start/` · `pause/` · `complete/` · `PATCH …/rollout/` |
| Results | `POST …/experiments/{id}/results/refresh/` (≤ 1 per 5 min) · `GET …/results/` → `{results:{as_of, payload:{srm_p_value, metrics:[{metric_id, variants:{key:{n,sum,sum_squares}}, inference:{key:{lift,ci_low,ci_high,chance_to_win}}}]}}}` |
| Flag write | `PATCH /api/__future__/environments/{env}/features/{id}/` `{environment_default:{value, variants:[{id, weight}]}}` (experimental endpoint) and legacy feature-state endpoints |
| Events (self-hosted) | `POST /api/v1/events` (SDK sends to `<eventsApiUrl>v1/events`) |

Feature/MV-option creation endpoints and the exact "ship" write sequence are verified against a
running instance during the build (see §8).

## 8. Ship-the-winner semantics

Experiment rollouts are a system segment override (percentage split + variant weights); system
overrides cannot be deleted through the public API. The ship sequence is therefore settled
empirically on the local instance during the build, with this acceptance test: *after ship, every
new identity — inside or outside the old rollout — receives the winner's copy, and the experiment
is `completed` with frozen results.* Candidate sequence: `complete` → set environment default to
the winner (variant weight 100 or value = winner copy) → update the rollout override's weights via
the dashboard's feature-state write path. The CLI and dashboard share one implementation.

## 9. Error handling

- Flagsmith down at session start → base copy, `fallback` variant, no exposure; logged.
- Events are fire-and-forget through the SDK's buffered processor; flushed on shutdown.
- Malformed copy bundle → per-tool fallback to base copy + warning in dashboard.
- Results refresh throttled (HTTP 429 with retry-after) → dashboard shows countdown.
- Runner: provider 429/5xx → exponential backoff; session timeouts → reported as failure with
  reason `timeout` (still a real outcome).

## 10. Testing

- Unit (vitest): stats parity, copy overlay/validation, identity/traits, outcome classification,
  every task verifier (correct path passes; typical mistakes fail), domain rules.
- Integration: MCP client ↔ ShopDesk over real Streamable HTTP on an ephemeral port with an
  in-memory fake Flagsmith asserting exposures and events.
- End-to-end (local): self-hosted Flagsmith in Docker → CLI setup → server → plumbing smoke run →
  events visible in Flagsmith → results computed → ship verified; plus a couple of real Claude Code
  sessions to prove real-client compatibility.

## 11. Demo video outline (≤ 3 min)

1. Problem (20s): an agent refunds ₹12.50 as `12.5`; the paper's 97.1% / +5.85 pp / 16.67%
   regressions.
2. Build (40s): the flag holding copy, the 10-line library, ShopDesk.
3. Live experiment (60s): runner fires real agents; Mission Control shows sessions, failure modes;
   Flagsmith results page with chance to win.
4. Explain (30s): failure-mode breakdown + guardrails (tokens/calls).
5. Ship (20s): approval modal → API calls → new sessions get the winner; Flagsmith audit log.
6. Reuse (10s): `npm i @toolsmith/mcp`, self-hosted compose.

## 12. Calls made by the builder (not decided by the user)

- Name *Toolsmith*; primary Track 01; TypeScript/Node 22 monorepo; MCP TS SDK v1.32.2 (mature,
  low-level `Server` for per-session `tools/list`) rather than the new v2 split packages; Express 5;
  React + Vite dashboard; zod 4; vitest.
- Demo domain ShopDesk; copy-only variants; four metrics as in §6.3; 50/50 at 100% rollout.
- Identity = runner run ID header, else MCP session ID.
- Default model `claude-haiku-5-5`; OpenAI-compatible and Claude Code headless providers.
- Self-hosted Flagsmith for development and the main demo; Cloud supported via config.

## 13. Risks

| Risk | Mitigation |
|---|---|
| Hackathon rules may expect work to start Nov 26 | Flag to the user; keep history clean; confirm with organisers |
| Experimentation beta API changes | One admin module, pinned versions, UI fallback documented |
| LLM traffic cost / no keys | Model mix incl. free tiers; Claude Code headless mode |
| Guided copy doesn't win | Still a valid, explainable result (the paper predicts regressions); iterate with a third variant |
| Cloud managed warehouse plan limits | Self-hosted path is first-class |
| 5-minute results throttle | Live estimate with identical maths; official refresh shown separately |

## 14. Stretch

- **Copy Doctor**: cluster failure modes, have an LLM draft a new variant, human edits/approves,
  CLI adds it as a new multivariate option and starts the next experiment.
- Segment-targeted copy (e.g. per `agent_model` family) using Flagsmith segments.
- Publish `@toolsmith/mcp` to npm.
