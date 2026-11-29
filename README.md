# Toolsmith

**A/B test what AI agents see.** Toolsmith serves your MCP server's tool descriptions from a
Flagsmith flag, measures what real AI agents do with them using Flagsmith Experimentation, and
ships the winning copy with one approved click — no redeploy.

Built for *Toggle Wars: The Flagsmith Experimentation Hackathon* (WeMakeDevs) — **Track 01: Test Something Real**.

![Mission Control](docs/screenshots/01-smoke-dashboard-verdict-and-results.jpg)
<sub>Mission Control during a plumbing smoke run (scripted agent, so both arms are identical by design). See [docs/screenshots](docs/screenshots/).</sub>

---

## Contents

1. [The problem](#the-problem)
2. [What Toolsmith does](#what-toolsmith-does)
3. [Architecture](#architecture)
   - [System context](#system-context)
   - [Components](#components)
   - [One agent session, end to end](#one-agent-session-end-to-end)
   - [From events to Flagsmith metrics](#from-events-to-flagsmith-metrics)
   - [Shipping the winner](#shipping-the-winner)
   - [Deployment](#deployment)
4. [How Flagsmith does the work](#how-flagsmith-does-the-work)
5. [The experiment](#the-experiment)
6. [ShopDesk: the MCP server under test](#shopdesk-the-mcp-server-under-test)
7. [Quick start](#quick-start)
8. [Running the real experiment](#running-the-real-experiment)
9. [Configuration](#configuration)
10. [Use the library on your own MCP server](#use-the-library-on-your-own-mcp-server)
11. [HTTP API](#http-api)
12. [Repository layout](#repository-layout)
13. [Testing and verification](#testing-and-verification)
14. [Design decisions and limits](#design-decisions-and-limits)

---

## The problem

AI agents now reach products through MCP servers. The only interface an agent ever sees is the
**tool copy**: a description and a JSON schema per tool. When that copy is vague, agents send
rupees where the API wants paise, invent order IDs, write "India" where the API wants `IN`, or
refund an order that should have gone to a human. The user sees a confused assistant; the server
team sees nothing.

This is common and unsolved. A study of 856 tools across 103 MCP servers found that **97.1% of
tool descriptions contain at least one smell**. Rewriting them raised task success by a **median
of 5.85 percentage points** — but **increased execution steps by 67.46%** and **made results
worse in 16.67% of cases**, and no single rewrite recipe won across models and domains
([Hasan et al., arXiv:2602.14878](https://arxiv.org/abs/2602.14878)).

So "follow best practices" is not an answer. You have to test copy on *your* tools with *your*
users' agents, with guardrails on cost. That is an experiment — and agents are simply a new kind
of user.

## What Toolsmith does

| Piece | What it is |
|---|---|
| **`@toolsmith/mcp`** | A library that wraps any TypeScript MCP server. Each agent session becomes a Flagsmith identity; its first `tools/list` evaluates the copy flag (recording the exposure) and serves that variant's descriptions. Every tool call is validated against the real contract and reported to Flagsmith as an event. A disabled flag is a kill switch back to base copy. |
| **ShopDesk** | A realistic customer-support MCP server (orders, refunds, addresses, store credit, escalation) with the classic agent traps and ten tasks whose outcome is checked in the store. |
| **Runner** | Real agent traffic: Claude via the Messages API, any OpenAI-compatible model, or Claude Code headless as an unmodified MCP client. |
| **Mission Control** | A live dashboard: sessions as they happen, why agents fail, the copy side by side, Flagsmith's official results, and a ship dialog that shows the exact API calls before a person approves them. |
| **`toolsmith` CLI** | Bootstraps self-hosted Flagsmith, creates the flag, variants, metrics and experiment, prints results and ships a winner. |

---

## Architecture

### System context

Who talks to whom. Everything on the left is real software doing real work; Flagsmith is the
system of record for assignment, events and results.

```mermaid
flowchart LR
    subgraph Agents["AI agents (the users)"]
        A1["Claude via Messages API"]
        A2["OpenAI-compatible models"]
        A3["Claude Code / Cursor / any MCP client"]
    end

    Runner["Runner<br/>apps/runner"]
    ShopDesk["ShopDesk MCP server<br/>apps/shopdesk<br/>+ @toolsmith/mcp"]
    Dashboard["Mission Control<br/>apps/dashboard"]
    CLI["toolsmith CLI<br/>apps/cli"]
    Person(["Person running<br/>the experiment"])

    subgraph Flagsmith["Flagsmith (self-hosted or Cloud)"]
        Flag["Multivariate flag<br/>shopdesk_tool_copy"]
        Exp["Experiment + 4 metrics<br/>Bayesian results"]
        WH[("Warehouse<br/>events")]
    end

    A1 & A2 --- Runner
    Runner -- "MCP over HTTP<br/>x-agent-id, x-agent-model" --> ShopDesk
    A3 -- "MCP over HTTP" --> ShopDesk
    Runner -- "report run for verification" --> ShopDesk
    ShopDesk -- "getExperimentFlag<br/>(exposure)" --> Flag
    ShopDesk -- "trackEvent" --> WH
    WH --> Exp
    ShopDesk -- "Admin API: results,<br/>auto-refresh, ship" --> Exp
    Dashboard -- "SSE + REST" --> ShopDesk
    Person --> Dashboard
    Person --> CLI
    CLI -- "Admin API: bootstrap,<br/>setup, status, ship" --> Flagsmith
```

### Components

How the monorepo is put together. Arrows are imports; packages are reusable, apps are wiring.

```mermaid
flowchart TB
    subgraph packages["packages/ (reusable)"]
        stats["@toolsmith/stats<br/>Flagsmith's Bayesian maths<br/>(lift, 95% interval, chance to win, SRM)"]
        mcp["@toolsmith/mcp<br/>Toolsmith · copy bundles ·<br/>defineTool · outcome classification"]
        admin["@toolsmith/flagsmith-admin<br/>Admin + Experimentation client ·<br/>setupExperiment · interpretResults · shipWinner"]
    end

    subgraph apps["apps/ (wiring)"]
        subgraph shopdesk["shopdesk"]
            domain["domain/<br/>seed · Store · tools · copy"]
            tasks["tasks/<br/>10 templates · verifyTask"]
            server["server/<br/>MCP sessions · registry · live stats ·<br/>SSE hub · experiment service"]
        end
        runner["runner<br/>providers: anthropic · openai ·<br/>claude-code · scripted (smoke)"]
        cli["cli<br/>bootstrap-local · setup ·<br/>status · refresh · ship"]
        dashboard["dashboard (React)<br/>verdict · compare · results ·<br/>failures · feed · copy · ship"]
    end

    flagsmithSDK[["@flagsmith/nodejs 9.3"]]
    mcpSDK[["@modelcontextprotocol/sdk 1.32"]]
    anthropicSDK[["@anthropic-ai/sdk"]]

    mcp --> mcpSDK
    domain --> mcp
    server --> mcp
    server --> stats
    server --> admin
    server --> tasks
    tasks --> domain
    server -. "Flagsmith client" .-> flagsmithSDK
    admin --> stats
    runner --> tasks
    runner --> mcpSDK
    runner --> anthropicSDK
    cli --> admin
    cli --> domain
    dashboard -. "types only" .-> server
```

### One agent session, end to end

What happens from the moment an agent connects until its result counts in Flagsmith.

```mermaid
sequenceDiagram
    autonumber
    participant R as Runner (or any MCP client)
    participant LLM as Model
    participant S as ShopDesk + Toolsmith
    participant F as Flagsmith

    R->>S: POST /mcp initialize<br/>x-agent-id: run-…, x-agent-model: anthropic:claude-…
    S->>S: identity = run id · fresh Store for this identity
    R->>S: tools/list
    S->>F: getExperimentFlag(shopdesk_tool_copy, identity, traits)
    F-->>S: value = copy bundle, variant = guided, inExperiment
    Note over S,F: SDK records the $flag_exposure event
    S-->>R: 7 tools with the guided descriptions
    R->>LLM: system prompt + task prompt + tools
    loop until done or 12 turns
        LLM-->>R: tool_use(refund_order, {...})
        R->>S: tools/call
        S->>S: validate against the real contract (zod)<br/>run handler on the Store
        S->>F: trackEvent tool_call (+ tool_error if it failed)
        S-->>R: result or agent-readable error
        R->>LLM: tool_result
    end
    R->>S: POST /api/runs/{runId}/complete {taskId, seed, tokens}
    S->>S: verifyTask(task, store mutations)
    S->>F: trackEvent task_success (only if verified)<br/>trackEvent agent_tokens (value = tokens)
    S-->>R: {variant, verdict}
    S-->>S: SSE update to Mission Control
```

Key properties:

- **The variant is decided once per identity.** A reconnect with the same `x-agent-id` reuses the
  resolved copy, so an agent never sees two variants.
- **Flagsmith down or slow?** After `TOOLSMITH_FLAG_TIMEOUT_MS` the session gets base copy as
  variant `fallback`, with no exposure, and tool calls keep working.
- **Success is never self-reported.** The server checks the store: right order, exact amount in
  paise, right reason, ISO country code, correct date, escalation when a tool must not be used.

### From events to Flagsmith metrics

Every number in the experiment comes from a real event. The SDK buffers events and posts them to
Flagsmith's events endpoint; Flagsmith joins them to exposures per identity.

```mermaid
flowchart LR
    subgraph sources["Where events come from"]
        L["tools/list"]
        C["tools/call"]
        V["task verification"]
    end

    L -- "$flag_exposure (SDK)" --> EXP[["Exposures<br/>who saw which variant"]]
    C -- "tool_call (every call)" --> M3["Tool calls<br/>count · down · should not increase"]
    C -- "tool_error (failed call)" --> M2["Tool errors<br/>count · down · decrease"]
    V -- "task_success (verified)" --> M1["★ Task success<br/>occurrence · up · increase"]
    V -- "agent_tokens (value = tokens)" --> M4["Agent tokens<br/>sum · down · should not increase"]

    EXP & M1 & M2 & M3 & M4 --> B["Flagsmith Bayesian engine<br/>per variant vs control:<br/>lift · 95% credible interval · chance to win · SRM check"]
    B --> D1["Flagsmith experiment page"]
    B --> D2["Mission Control → Flagsmith results"]
```

Mission Control also computes a **live estimate** straight from its own session log using the
same formulas (`@toolsmith/stats` is a line-for-line port of Flagsmith's `stats.py`, checked
against an independent Python reference). It is labelled as an estimate; Flagsmith's numbers are
the source of truth, and ShopDesk asks Flagsmith to recompute them every 5 minutes (the minimum
Flagsmith allows).

### Shipping the winner

An experiment's rollout is a **system segment override** in Flagsmith: completing the experiment
alone keeps serving the split, and editing that override directly is refused (409
`system_segment_modification`). The sequence below is the one verified on Flagsmith 2.290.0.

```mermaid
sequenceDiagram
    autonumber
    actor P as Person
    participant D as Mission Control / CLI
    participant S as ShopDesk
    participant F as Flagsmith

    P->>D: Ship a winner → pick "guided"
    D->>S: GET /api/experiment (ship plan for "guided")
    D-->>P: the exact 4 API calls, "I approve" checkbox
    P->>D: approve
    D->>S: POST /api/experiment/ship {variant: "guided", confirm: true}
    S->>F: POST …/experiments/{id}/pause/
    Note right of F: stop enrolling → nobody is exposed to two variants
    S->>F: PATCH …/experiments/{id}/rollout/  (guided 100%)
    Note right of F: everyone in the rollout now gets guided
    S->>F: POST …/experiments/{id}/complete/
    Note right of F: results frozen, flag unlocked
    S->>F: PATCH /api/__future__/…/features/{id}/  (value = guided copy, weights 0)
    Note right of F: everyone else gets guided too
    S-->>D: report: 4 steps ✓
    Note over S,F: next agent session → tools/list → guided copy, no redeploy
```

The CLI does the same thing with `npm run toolsmith -- ship guided`, which asks you to type the
variant name to approve.

### Deployment

The whole stack runs on one machine. Flagsmith is self-hosted with Docker; everything else is
Node processes.

```mermaid
flowchart TB
    subgraph docker["Docker Compose · infra/flagsmith"]
        PG[("postgres:15.5<br/>flags + experiment events<br/>(Flagsmith database warehouse)")]
        API["flagsmith:latest (2.290.0)<br/>API + UI :8000<br/>EXPERIMENTATION_ENABLED=true"]
        TP["flagsmith task processor<br/>computes results"]
        API --- PG
        TP --- PG
    end

    subgraph node["Node 22 processes"]
        SD["ShopDesk  :3030 (127.0.0.1)<br/>/mcp · /api · Mission Control"]
        RN["Runner (on demand)"]
        CL["toolsmith CLI (on demand)"]
    end

    Browser["Browser"] --> SD
    Browser --> API
    RN --> SD
    SD --> API
    CL --> API
    RN --> LLMs["LLM providers<br/>Anthropic · OpenAI-compatible · Claude Code"]
```

With Flagsmith Cloud, the Docker box is replaced by `app.flagsmith.com` and its managed
warehouse; nothing else changes.

---

## How Flagsmith does the work

| Flagsmith feature | Role in Toolsmith |
|---|---|
| Multivariate flag `shopdesk_tool_copy` | holds the copy bundles: `control` (terse, as shipped) and `guided` (purpose, prerequisites, units, formats, examples). Also the kill switch. |
| Identities and traits | one identity per agent run; traits `client_name`, `client_version`, `agent_model` |
| `getExperimentFlag` | serves the variant and records the exposure in one call |
| Custom events | `tool_call`, `tool_error`, `task_success`, `agent_tokens` |
| Experiment metrics | Task success (primary) · Tool errors · Tool calls (guardrail) · Agent tokens (guardrail) |
| Bayesian results | the source of truth in Mission Control and the CLI |
| Experimentation API | create, start, pause, rollout, complete, refresh results, read results |
| Flag API (`__future__`) | the final ship step: the winner becomes the flag's own value |
| Self-hosted Flagsmith | one-command local stack with the "Flagsmith database" warehouse |

## The experiment

> **Does rewriting ShopDesk's tool descriptions with explicit purpose, prerequisites, formats and
> examples (`guided`) increase the share of support tasks AI agents complete correctly — without
> increasing tool calls or token cost?**

| Metric | Event | Aggregation | Better | Expected |
|---|---|---|---|---|
| ★ Task success | `task_success` | occurrence | higher | increase |
| Tool errors | `tool_error` | count | lower | decrease |
| Tool calls | `tool_call` | count | lower | should not increase |
| Agent tokens | `agent_tokens` | sum | lower | should not increase |

The two guardrails encode the paper's warning: better copy can cost more steps and tokens.
Rollout is 100% of sessions, split 50/50, bucketed by identity.

**Honesty rules.** Results come only from real agents. Whatever Flagsmith reports is the result —
including "guided lost" or "inconclusive". Every session's outcome is kept in `data/runs.jsonl`
and `data/sessions.jsonl`. The scripted agent (`--smoke`) exists only to test plumbing and is
labelled `scripted:scripted` everywhere.

## ShopDesk: the MCP server under test

ShopDesk is an online store's support back office. Money is in integer **paise** (Stripe-style
minor units), IDs have fixed formats, and some requests must be escalated. Its error messages are
the same in every variant; only the tool copy changes.

| Tool | Real contract | The trap |
|---|---|---|
| `find_customer` | name, email or `CUS-####` | agents skip the lookup and pass names to other tools |
| `list_orders` | `customer_id` `CUS-####`, optional status | names instead of ids |
| `get_order` | `ORD-#####` → line items `LI-#`, prices in paise | invented ids |
| `refund_order` | integer paise, reason ∈ damaged · not_delivered · wrong_item · changed_mind, only delivered (or undelivered shipped) orders | rupees vs paise, free-text reasons, refunding cancelled orders |
| `update_shipping_address` | only while `processing`, ISO 3166 alpha-2 country | "India" vs `IN`, already-shipped orders |
| `issue_store_credit` | paise, `YYYY-MM-DD` within a year | relative dates, units |
| `escalate_to_human` | summary, optional order | forcing another tool instead |

The ten task templates: refund one damaged item · partial refund stated in rupees · refund an
order that never arrived · refund a wrong item found by order date · address change given with a
country name · address change after shipping (escalate) · store credit until the end of next
month · store credit by email for 30 days · refund request on a cancelled order (escalate) · full
refund for a damaged order found by date.

Each session gets its own copy of the store (40 customers, 120 orders), generated
deterministically relative to ShopDesk's **today** — the real date in `TOOLSMITH_TIMEZONE` — so
every agent faces the same world and every outcome can be checked.

![Copy comparison](docs/screenshots/04-copy-control-vs-guided-refund-order.jpg)

---

## Quick start

Needs **Node 22+** and **Docker**.

```bash
npm install
npm run stack:up                      # self-hosted Flagsmith at http://localhost:8000
npm run toolsmith -- bootstrap-local  # admin user, organisation, project, environment, API key → .env
npm run toolsmith -- setup            # copy flag, variants, metrics, running experiment
npm run dashboard:build
npm run shopdesk                      # Mission Control http://localhost:3030 · MCP http://localhost:3030/mcp
```

`bootstrap-local` writes a local admin login to `.env` (`FLAGSMITH_LOCAL_ADMIN_EMAIL` /
`FLAGSMITH_LOCAL_ADMIN_PASSWORD`) for the Flagsmith UI. `.env` is git-ignored.

### Flagsmith Cloud

Create an environment with the managed warehouse and an Organisation API key, then set in `.env`:
`FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_ADMIN_API_URL=https://api.flagsmith.com/api/v1/`,
`FLAGSMITH_ADMIN_KEY`, `FLAGSMITH_PROJECT_ID`, `FLAGSMITH_DASHBOARD_URL=https://app.flagsmith.com`.
Leave `FLAGSMITH_API_URL` and `FLAGSMITH_EVENTS_URL` empty. Run `npm run toolsmith -- setup`.

## Running the real experiment

Send real agents from a second terminal:

```bash
# Claude (ANTHROPIC_API_KEY, or an `ant auth login` profile)
npm run agents -- --sessions 300 --concurrency 6 --models anthropic:claude-opus-5-5

# a mix of models, used round-robin (OPENAI_API_KEY, OPENAI_BASE_URL for any compatible API)
npm run agents -- --sessions 300 --models anthropic:claude-haiku-5-5,openai:<model>

# Claude Code as the agent, through your own Claude Code login
npm run agents -- --sessions 20 --concurrency 2 --models claude-code:haiku
```

About 150 sessions per variant detect a 15-point change. Cheaper models make the run cheaper and
are often where copy matters most. The runner runs its first session alone and stops if the
provider fails, so a bad key wastes one exposure, not a batch. Claude Code sessions use roughly
200k tokens each because of Claude Code's own system prompt, so keep them out of the token
guardrail comparison.

Any MCP client can join the experiment too:

```bash
claude mcp add --transport http shopdesk http://localhost:3030/mcp
```

Read and act on the results:

```bash
npm run toolsmith -- status           # Flagsmith's results in the terminal
npm run toolsmith -- refresh          # ask Flagsmith to recompute now (ShopDesk also does it every 5 min)
npm run toolsmith -- ship guided      # type "guided" to approve
```

Or use **Refresh results** and **Ship a winner** in Mission Control.

## Configuration

Everything that varies between machines or over time comes from `.env` (see `.env.example`).

| Variable | Default | What it does |
|---|---|---|
| `FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_API_URL`, `FLAGSMITH_EVENTS_URL` | written by `bootstrap-local` | SDK connection for flags and events |
| `FLAGSMITH_ADMIN_API_URL`, `FLAGSMITH_ADMIN_KEY`, `FLAGSMITH_PROJECT_ID` | written by `bootstrap-local` | Admin API: setup, results, ship |
| `FLAGSMITH_DASHBOARD_URL` | Flagsmith origin | where "Open in Flagsmith" links go |
| `TOOLSMITH_FLAG` | `shopdesk_tool_copy` | the copy flag |
| `TOOLSMITH_STATE` | `.toolsmith/state.json` | ids written by `setup` |
| `TOOLSMITH_RESULTS_REFRESH_MS` | `300000` | how often ShopDesk asks Flagsmith to recompute results (`0` = only on demand) |
| `TOOLSMITH_FLAG_TIMEOUT_MS` | `8000` | how long an agent waits for the flag before base copy |
| `TOOLSMITH_TIMEZONE` / `TOOLSMITH_TODAY` | `Asia/Kolkata` / the real date | ShopDesk's clock; store dates and tasks are generated relative to it |
| `TOOLSMITH_LOG` | `data/sessions.jsonl` | completed-session log, replayed on restart |
| `PORT`, `HOST` | `3030`, `127.0.0.1` | where ShopDesk listens (localhost only by default: the API can ship) |
| `SHOPDESK_URL` | `http://localhost:3030` | dashboard dev-server proxy target |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENAI_BASE_URL` | — | runner providers |

CLI options: `bootstrap-local --url --organisation --project --environment --email`;
`setup --flag --rollout`; every command takes `--state`. Runner options: `--server --sessions
--concurrency --models --task --seed --max-turns --log --smoke` (`npm run agents -- --help`).

## Use the library on your own MCP server

```ts
import { Flagsmith } from '@flagsmith/nodejs';
import { defineTool, Toolsmith } from '@toolsmith/mcp';
import { z } from 'zod';

const flagsmith = new Flagsmith({ environmentKey: process.env.FLAGSMITH_ENVIRONMENT_KEY!, enableEvents: true });

const toolsmith = new Toolsmith({
  flagsmith,
  flag: 'my_tool_copy',
  tools: [
    defineTool({
      name: 'refund_order',
      description: 'Refund an order.',              // base copy: used when the flag is off or unreachable
      input: z.strictObject({
        order_id: z.string(),
        amount: z.number().int().describe('Refund amount'),
      }),
      handler: (args, { context }) => ({ ok: true, data: context.refund(args) }),
    }),
  ],
  observer: (event) => console.log(event),           // optional: session.copy / tool.call events
});

// one server per MCP session
const server = toolsmith.createServer({ name: 'my-server', version: '1.0.0' }, { identity: sessionId, context });
await server.connect(transport);
```

The flag's value is a **copy bundle** (≤ 20,000 characters, Flagsmith's default value limit):

```json
{
  "version": 1,
  "tools": {
    "refund_order": {
      "description": "Refund money for a delivered order. Amounts are integers in paise: ₹125.50 → 12550.",
      "params": { "amount": "Integer paise, e.g. ₹249.50 → 24950." }
    }
  }
}
```

Only descriptions change; schemas and validation stay the same for every variant. Anything
malformed falls back to base copy with a warning — a bad flag edit can never take a server down.

## HTTP API

ShopDesk's endpoints (all on `PORT`, default 3030):

| Method and path | Purpose |
|---|---|
| `POST/GET/DELETE /mcp` | MCP Streamable HTTP; optional headers `x-agent-id`, `x-agent-model` |
| `POST /api/runs/:runId/complete` | `{taskId, seed, model?, provider?, tokens?, turns?, error?}` → verifies the task, sends `task_success` / `agent_tokens` once, returns `{identity, variant, verdict}` |
| `GET /api/snapshot` | live per-variant stats, sessions, failure modes, copies |
| `GET /api/stream` | server-sent events: a snapshot on connect, then every session update |
| `GET /api/experiment` | the Flagsmith experiment with interpreted results and ship plans |
| `POST /api/experiment/refresh` | ask Flagsmith to recompute results |
| `POST /api/experiment/ship` | `{variant, confirm: true}` → runs the ship sequence; 400 without `confirm`, 409 if already completed |
| `GET /api/health` | `{ok, flagsmith, experiment}` |

## Repository layout

```
packages/
  stats/             Flagsmith's Bayesian maths in TypeScript (+ Python reference)
  mcp/               @toolsmith/mcp: Toolsmith, copy bundles, defineTool, outcomes
  flagsmith-admin/   Admin + Experimentation client: setup, results, ship (+ fake API for tests)
apps/
  shopdesk/
    copy/            control.json, guided.json  (the variants under test)
    src/domain/      seed data, Store rules, tools, dates
    src/tasks/       10 task templates and the verifier
    src/server/      MCP sessions, registry, live stats, SSE, experiment service
  runner/            real-agent traffic (anthropic, openai, claude-code, scripted smoke)
  cli/               toolsmith CLI (+ dev/ship-probe.ts, how the ship sequence was verified)
  dashboard/         Mission Control (React + Vite, builds into apps/shopdesk/public)
infra/flagsmith/     self-hosted Flagsmith with experimentation enabled
docs/                design spec, plan, verification log, demo script, submission text, screenshots
```

## Testing and verification

```bash
npm test            # 161 tests across 24 files
npm run typecheck   # every package and app
```

Highlights:

- **Stats parity:** expected values in `packages/stats` come from an independent Python
  implementation of the same formulas.
- **Library behaviour:** per-session copy, one flag evaluation per session, client info as traits,
  fallback on rejection, timeout or a disabled flag, outcome classification, events with metadata.
- **ShopDesk:** store rules, every task solvable and every typical mistake failing, isolated stores,
  reconnects keep their variant, completion is idempotent, the session log replays.
- **Admin client:** setup order and bodies, idempotency, results interpretation, the ship
  sequence, typed ship errors.

Live checks against self-hosted Flagsmith 2.290.0 — bootstrap, setup, exposures and events
reaching the warehouse, Flagsmith computing results, the ship sequence, real Claude Code sessions —
are recorded in [docs/verification.md](docs/verification.md).

## Design decisions and limits

- **Copy-only variants.** Schemas, validation and error messages are identical across variants,
  so the experiment isolates the words agents read.
- **One identity per agent run**, not per human: agents are the users being tested.
- **Remote evaluation only** — Flagsmith Experimentation does not support local evaluation yet.
- **Results refresh at most every 5 minutes** (a Flagsmith limit); Mission Control's live
  estimate fills the gap and is labelled as such.
- **Ship needs a person.** The API refuses without `confirm: true`; the dashboard and CLI show the
  exact calls first.
- **ShopDesk binds to 127.0.0.1** by default because its API can ship experiments.
- **TypeScript MCP servers only** for now; the copy-bundle format is language-neutral.

## License

MIT
