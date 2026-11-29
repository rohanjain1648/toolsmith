# Devpost Submission — Toolsmith

> Paste each section into the matching Devpost field. Items in `<angle brackets>` must be filled in before submitting. Do not publish invented numbers: the results section must come from the real Flagsmith run.

---

## Project name
Toolsmith

## Tagline (≤ 60 chars)
A/B test what AI agents see, and ship the winner.

## Elevator pitch (short description)
Toolsmith serves your MCP server's tool descriptions from a Flagsmith flag. It measures what real AI agents do with each version using Flagsmith Experimentation, then ships the winning copy with one approved click and no redeploy.

## Hackathon / Track
Toggle Wars: The Flagsmith Experimentation Hackathon, Track 01: Test Something Real.

## Built with
TypeScript · Node.js 22 · Flagsmith (self-hosted 2.290.0, Experimentation) · `@flagsmith/nodejs` 9.3.0 · Model Context Protocol (`@modelcontextprotocol/sdk`) · Zod · React · Vite · Server-Sent Events · Docker / Docker Compose · PostgreSQL · Anthropic Claude API · OpenAI-compatible APIs · Claude Code · Vitest

## Links
- GitHub repo: `<add GitHub link>`
- Demo video: `<add YouTube/Vimeo link>`
- Try it: run locally with `npm run stack:up` (see "How to run" below)

---

## Inspiration

AI agents now use products through MCP servers, and the only interface an agent ever sees is the tool copy: a description and a schema per tool. When that copy is vague, agents:

- send rupees where the API wants paise,
- invent order IDs,
- write "India" where the API wants `IN`,
- refund an order that should have been escalated to a human.

The user sees a confused assistant. The server team sees nothing.

The problem is common. A study of 856 tools across 103 MCP servers found that **97.1% of tool descriptions contain at least one smell**. Rewriting them raised task success by a **median of 5.85 percentage points**. It also **increased execution steps by 67.46%** and **made results worse in 16.67% of cases**. No single recipe won across models and domains ([Hasan et al., arXiv:2602.14878](https://arxiv.org/abs/2602.14878)).

So "follow best practices" is not the answer. You have to test copy on your own tools, with your own users' agents, and put guardrails on cost. That is an experiment, and agents are just a new kind of user. Flagsmith Experimentation is built for exactly that.

## What it does

Toolsmith is a drop-in library plus a control room for experimenting on agent-facing copy.

1. **`@toolsmith/mcp`** wraps any TypeScript MCP server. Each agent session becomes a Flagsmith identity. Its first `tools/list` evaluates the copy flag, which records the exposure, and serves that variant's descriptions and parameter docs.
2. **Every tool call is validated** against the real contract and reported as a `tool_call` or `tool_error` event.
3. **Task success is never self-reported.** After each run, the demo server (ShopDesk) checks the store: right order, exact amount in paise, right reason, ISO country code, correct date, and escalation when a tool must not be used. The result is sent as `task_success` and `agent_tokens`.
4. **Mission Control** (React dashboard) shows live session feeds, a variant comparison, a failure-mode breakdown, and Flagsmith's Bayesian results.
5. **Ship a winner** runs the approved rollout: pause the experiment, roll out the winner to 100%, complete it, and set it as the environment default. This needs a typed confirmation, for example typing `guided`.
6. **Kill switch:** a disabled flag, or an unreachable Flagsmith, falls back to the base copy.

```
agent session ──initialize──▶ ShopDesk MCP server ── getExperimentFlag(copy flag, session) ──▶ Flagsmith
               ◀─tools/list── copy for its variant           │ exposure
               ──tools/call─▶ validated against the real contract ── trackEvent(tool_call / tool_error)
runner ── complete(run) ────▶ verify the task in the store ── trackEvent(task_success, agent_tokens)
Mission Control ◀── live stats + Flagsmith results ── approved ship ──▶ Flagsmith
```

## The real A/B test

**Question:** Does rewriting ShopDesk's tool descriptions with explicit purpose, prerequisites, formats and examples (`guided`) raise the share of support tasks AI agents complete correctly, without increasing tool calls or token cost?

| Item | Setup |
|---|---|
| Flag | Multivariate flag `shopdesk_tool_copy`: `control` vs `guided`, 50/50 over agent sessions |
| Primary metric | `task_success`, verified in the store |
| Guardrails | `tool_call` count and `agent_tokens`. Both encode the paper's warning that better copy can cost more steps and tokens. |
| Diagnostic metric | `tool_error` |
| Traffic | Real agents only: Claude models through the Anthropic API, any OpenAI-compatible model, and Claude Code through its own login |
| Sample size | About 150 sessions per variant are needed to detect a 15-point change |
| Analysis | Flagsmith's Bayesian results, plus a failure-mode breakdown showing which calls failed and why in each copy |

**Honesty rules:** results come only from real agents. Whatever Flagsmith says is reported, including "guided lost" or "inconclusive". Per-session logs are kept in `data/runs.jsonl`.

### Results

> `<Fill in from Flagsmith after the real run. Do not use the smoke-test numbers.>`

| | control | guided |
|---|---|---|
| Sessions | `<n>` | `<n>` |
| Task success | `<x%>` | `<y%>` |
| Lift / chance to win | `<…>` | `<…>` |
| Tool calls per session | `<…>` | `<…>` |
| Tokens per session | `<…>` | `<…>` |
| Models used | `<…>` | `<…>` |
| Decision | `<shipped guided / kept control / inconclusive>` | |

Most common failure modes in each arm: `<e.g. paise vs rupees, country name vs ISO code, refund instead of escalate>`

## How Flagsmith is used

- **Multivariate flag as remote config** for agent-facing copy, with the flag value carrying JSON `{"version":1,"tools":{...}}`. It is also a kill switch.
- **Identities and traits** per agent session, so real MCP clients join the experiment like any other user.
- **`getExperimentFlag` exposures** recorded at the first `tools/list`.
- **Four custom-event metrics**, two of them guardrails: `task_success`, `tool_error`, `tool_call`, `agent_tokens`.
- **Experimentation API** for Bayesian results, read on demand and rate-limited to once every 5 minutes.
- **Admin API** for idempotent setup (flag, variants, metrics, experiment) and for the ship sequence.
- **Self-hosted Flagsmith with experimentation on**, run with Docker Compose. Flagsmith Cloud is supported through `.env`.

## How we built it

Monorepo with npm workspaces:

| Path | Purpose |
|---|---|
| `packages/mcp` | `@toolsmith/mcp`, the library |
| `packages/stats` | Flagsmith's Bayesian maths in TypeScript, verified against an independent Python reference |
| `packages/flagsmith-admin` | Admin and Experimentation API client: setup, results, ship |
| `apps/shopdesk` | Demo MCP server with support tools, task verification, live stats, dashboard API |
| `apps/dashboard` | Mission Control (React + Vite, SSE) |
| `apps/runner` | Real-agent traffic: Anthropic, OpenAI-compatible, and Claude Code providers |
| `apps/cli` | `toolsmith` CLI: `bootstrap-local`, `setup`, `refresh`, `status`, `ship` |
| `infra/flagsmith` | Self-hosted Flagsmith stack |

Key design decisions:

- **Verify outcomes in the store, not in the agent's words.** The agent's own report of success is not used as a metric.
- **Contract validation uses `z.strictObject`**, so wrong units and hallucinated fields show up as `tool_error`.
- **Live stats mirror Flagsmith's maths**, so the dashboard stays responsive between Flagsmith refreshes. Flagsmith remains the source of truth.
- **Human-in-the-loop shipping.** Nothing reaches 100% without a typed approval.

## Verification (what we proved, and how)

- **157 automated tests across 23 files pass**, and `npm run typecheck` is clean.
- **Stats parity:** expected values come from an independent Python implementation of the same formulas.
- **Live checks against Flagsmith 2.290.0:**
  - `bootstrap-local` on a fresh instance creates the admin, project, environment and API key.
  - `setup` is idempotent: the second run made no changes.
  - 20 SDK identities were enrolled (split 9/11) and the warehouse received 40 events.
  - The ship sequence (pause → rollout winner → complete → environment default) gave every old and new identity the winner. Editing the rollout override directly returns 409 `system_segment_modification`.
  - The CLI `ship` cancel path changes nothing, and approval runs the four calls.
  - A plumbing smoke test with 120 scripted sessions proved exposures → events → results. It is labelled `scripted:scripted` and says nothing about copy quality.
  - 2 headless Claude Code sessions were bucketed into `guided`, both tasks were verified solved, and the events reached the warehouse.
  - The dashboard rendered in Chrome with live SSE data and Flagsmith results.

Full log: `docs/verification.md`.

## Challenges we ran into

- **Cold-start flag evaluation:** a cold self-hosted Flagsmith took about 3 s for its first identity evaluation, so one session got fallback copy. ShopDesk now warms the SDK at boot and waits up to 8 s (`TOOLSMITH_FLAG_TIMEOUT_MS`).
- **Rolling out a winner cleanly:** completing an experiment alone keeps the split, and the rollout override can't be edited directly. We found the working sequence (pause → rollout winner 100% → complete → environment default) by testing on throwaway flags.
- **Windows file locks:** Claude Code's temp folder stayed busy after exit (`EBUSY`), so cleanup is now best-effort.
- **Keeping the experiment honest:** it would have been easy to fill the dashboard with scripted traffic. We labelled scripted runs, kept them out of the reported experiment, and deleted all throwaway flags, metrics and experiments.

## Accomplishments we're proud of

- A real experiment on real agents, with success verified by the system under test rather than self-reported.
- A full loop from hypothesis to flag to exposure to metric to Bayesian result to approved ship, with no redeploy.
- Cost guardrails built into the experiment, following what the research says goes wrong.
- A reusable library that adds experimentation to an existing MCP server with a few lines of code.

## What we learned

- Agents are users, and they need the same discipline as any other users: hypotheses, guardrails, sample sizes and rollbacks.
- Copy that helps one model can hurt another, so results depend on which models you mix in.
- Exposure timing matters. For MCP, the right moment is the first `tools/list` of a session.

## What's next

- Per-tool copy experiments and multi-armed tests with more than two copy variants.
- Segment results by model and provider, since the paper shows no single recipe wins everywhere.
- Python MCP SDK support.
- Auto-suggested `guided` rewrites from observed `tool_error` patterns.
- Scheduled "copy regression" experiments whenever tools change.

## Why it matters

Every team shipping an MCP server has this blind spot. Toolsmith is a drop-in library. Copy changes need no redeploy, each change is measured on real agents, and a bad change is one toggle away from rollback.

## What's new

A/B testing is familiar. A/B testing with AI agents as the users, the agent-facing copy as the variant, and verified task outcomes as the metric is not something we found anywhere else.

---

## How to run (for judges)

Needs Node 22+ and Docker.

```bash
npm install
npm run stack:up                      # Flagsmith at http://localhost:8000
npm run toolsmith -- bootstrap-local  # admin user, project, environment, API key → .env
npm run toolsmith -- setup            # flag, variants, metrics, running experiment
npm run dashboard:build
npm run shopdesk                      # Mission Control http://localhost:3030 · MCP http://localhost:3030/mcp
```

Send real agents (another terminal):

```bash
npm run agents -- --sessions 300 --concurrency 6 --models anthropic:claude-opus-5-5
npm run agents -- --sessions 20 --concurrency 2 --models claude-code:haiku
```

Then read the results:

```bash
npm run toolsmith -- refresh
npm run toolsmith -- status
npm run toolsmith -- ship guided      # asks you to type "guided" to approve
```

Connect your own MCP client:

```bash
claude mcp add --transport http shopdesk http://localhost:3030/mcp
```

## Image gallery checklist
- [x] Project cover / banner image: `docs/screenshots/cover.png` (alt: `docs/screenshots/cover-alt.jpg`)
- [ ] Mission Control with live results (`docs/screenshots/`, replace the earlier smoke screenshot with a real-run one)
- [ ] Variant compare: control vs guided tool copy side by side
- [ ] Failure-mode breakdown
- [ ] Flagsmith experiment results page
- [ ] Ship dialog with typed approval
- [ ] Architecture diagram

## Demo video outline (about 3 min)
See `docs/demo-script.md`. Suggested flow:
1. **0:00** The problem: a vague tool description and an agent that sends rupees instead of paise.
2. **0:30** The experiment: the flag, the two copy variants and the four metrics in Flagsmith.
3. **1:00** Live agents running, and Mission Control updating.
4. **1:45** Flagsmith results, with guardrails and failure modes.
5. **2:15** Ship the winner with typed approval, then show new sessions getting the winner.
6. **2:40** The library snippet and the call to action.

## Team
`<names, roles, contact>`

## Submission checklist
- [ ] Real run completed (about 150+ sessions per arm), results table filled in above
- [ ] Repo public, with the MIT license
- [ ] Demo video uploaded and linked
- [ ] Screenshots added to the gallery
- [ ] Track selected: 01 — Test Something Real
- [ ] No secrets in `.env` or `data/` committed
