# Toolsmith Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship Toolsmith — a library, demo MCP server, real-agent runner, CLI and dashboard that A/B test MCP tool copy on live AI-agent traffic with Flagsmith Experimentation and ship the winner with human approval.

**Architecture:** npm-workspaces TypeScript monorepo run with `tsx` (no build step for Node code). `@toolsmith/mcp` wraps the MCP SDK's low-level `Server` per session, resolving tool copy from a Flagsmith multivariate flag and emitting outcome events. ShopDesk (Express) hosts `/mcp`, verifies tasks and streams live stats to a React dashboard. `@toolsmith/flagsmith-admin` owns every Admin/Experimentation API call and is shared by the CLI and the server.

**Tech Stack:** Node 22, TypeScript 5 (ESM), `@modelcontextprotocol/sdk` 1.32.2, `@flagsmith/nodejs` 9.3.0, zod 4, Express 5, `@anthropic-ai/sdk` 1.6.0, React 19 + Vite, vitest, tsx, Docker (self-hosted Flagsmith).

**Spec:** `docs/superpowers/specs/2026-11-07-toolsmith-design.md`

## Global Constraints

- Flag key `shopdesk_tool_copy`; variant keys `control` and `guided`; rollout 100%, split 50/50.
- Copy bundle JSON `{"version":1,"tools":{"<tool>":{"description":"…","params":{"<param>":"…"}}}}`, ≤ 20,000 chars.
- Metrics (name / event / aggregation / direction / expected): `Task success` / `task_success` / occurrence / up / increase; `Tool errors` / `tool_error` / count / down / decrease; `Tool calls` / `tool_call` / count / down / not_increase; `Agent tokens` / `agent_tokens` / sum / down / not_increase.
- Stats parity with Flagsmith `stats.py`: z = 1.959963984540054; inference only with ≥ 50 identities per arm and, for occurrence, ≥ 5 conversions per arm; SRM only with ≥ 100 identities; lower-is-better flips chance to win.
- Identity = `x-agent-id` request header if present, else MCP session id. Traits: `client_name`, `client_version`, `agent_model` (from `x-agent-model`).
- Flagsmith SDK: `enableEvents: true`; self-hosted events URL `<api origin>/api/`; flag evaluation timeout 3000 ms then fallback copy, variant `fallback`.
- Domain: currency INR, money in integer paise; "today" is `2026-11-26` (Asia/Kolkata); ids `CUS-####`, `ORD-#####`, `LI-#`; country codes ISO-3166 alpha-2.
- Results refresh at most once per 5 minutes; dashboard shows Flagsmith's numbers as the source of truth and its own as "live estimate".
- Ship always needs explicit approval (`confirm: true` in API, `--yes` or interactive yes in CLI).
- Scripted agent sessions carry `agent_model=scripted`; never reported as experiment results.
- Default model `claude-haiku-5-5`. Ports: Flagsmith 8000, ShopDesk 3030, dashboard dev 5173.

## Review Focus

1. An agent reconnects with the same `x-agent-id` (new MCP session): it must keep its variant and copy; exposure recorded once per identity — test `reconnect keeps variant` (Task 6).
2. The flag value is not JSON, has the wrong shape, or exceeds 20,000 chars: the session must still list tools using base copy and surface a warning — tests in Task 2.
3. Flagsmith rejects or hangs during `tools/list`: the agent must still get tools within ~3 s (variant `fallback`) — tests `falls back when flagsmith rejects` / `falls back on timeout` (Task 3).
4. The runner reports completion twice or for an unknown run: no second `task_success`, 404 for unknown — tests in Task 6.
5. Agents send wrong-typed or extra arguments (`amount: "12.50"`, unknown keys): outcome `invalid_arguments` with a message naming the field, never `exception` — tests in Tasks 3 and 4.

---

## File Structure

```
package.json, tsconfig.json, vitest.config.ts, .gitignore, .env.example, LICENSE
packages/stats/src/index.ts                 Bayesian maths (Task 1)
packages/mcp/src/{copy,tool,outcome,toolsmith,index}.ts   library (Tasks 2–3)
packages/flagsmith-admin/src/{client,types,setup,ship,results,state,index}.ts (Task 7)
apps/shopdesk/src/domain/{types,seed,store,tools,copy}.ts (Task 4)
apps/shopdesk/copy/{control,guided}.json     variant copy (Task 4)
apps/shopdesk/src/tasks/{templates,index}.ts  task suite (Task 5)
apps/shopdesk/src/server/{app,registry,live-stats,events,types,experiment}.ts (Tasks 6, 9)
apps/shopdesk/src/main.ts                    entrypoint (Task 6)
apps/cli/src/{main,config,bootstrap}.ts      CLI (Task 8)
infra/flagsmith/docker-compose.yml           self-hosted stack (Task 8)
apps/runner/src/{main,session,mcp,pool}.ts + providers/{types,anthropic,openai,claude-code,scripted}.ts (Task 10)
apps/dashboard/ (Vite app; builds into apps/shopdesk/public) (Task 11)
docs/{demo-script,submission}.md, README.md (Task 13)
```

---

### Task 1: Workspace scaffold + `@toolsmith/stats`

**Files:**
- Create: `package.json` (workspaces `packages/*`, `apps/*`; scripts `test: vitest run`, `typecheck: tsc --noEmit -p tsconfig.json`), `tsconfig.json` (strict, `"module": "ESNext"`, `"moduleResolution": "Bundler"`, `"jsx": "react-jsx"`, `noEmit`, includes `packages/*/src`, `apps/*/src`), `vitest.config.ts`, `.gitignore` (node_modules, .env, .toolsmith, data, apps/shopdesk/public), `packages/stats/package.json` (`name @toolsmith/stats`, `exports: ./src/index.ts`)
- Create: `packages/stats/src/index.ts`
- Test: `packages/stats/src/index.test.ts`

**Interfaces:**
- Produces:
  - `interface VariantStats { n: number; sum: number; sumSquares: number }`
  - `interface Inference { lift: number; ciLow: number; ciHigh: number; chanceToWin: number }`
  - `type Aggregation = 'occurrence' | 'count' | 'sum' | 'mean'`
  - `statsFromValues(values: number[]): VariantStats`
  - `compareToControl(control: VariantStats, treatment: VariantStats): Inference | null`
  - `inferTreatment(spec: { aggregation: Aggregation; lowerIsBetter: boolean }, control: VariantStats | undefined, treatment: VariantStats): Inference | null`
  - `srmPValue(observed: number[], expectedShares: number[]): number | null`
  - `MIN_IDENTITIES_PER_VARIANT = 50`, `MIN_CONVERSIONS_PER_VARIANT = 5`, `SRM_MIN_TOTAL_IDENTITIES = 100`, `Z_95 = 1.959963984540054`

- [ ] **Step 1: Install root dev deps** — `npm i -D typescript@5 tsx vitest @types/node` at root; `npm install` succeeds.
- [ ] **Step 2: Write failing tests.** Expected numbers are computed once with Python using the exact `stats.py` formulas (`statistics.NormalDist`) and pasted with 1e-9 tolerance:
  - `compareToControl matches flagsmith for 60/100 vs 75/100 occurrence` → lift 0.25, ciLow/ciHigh/chanceToWin = Python values.
  - `returns null when an arm has n<2 or control mean <= 0`.
  - `zero standard error gives exact result` (all-equal values; chanceToWin 1 when lift>0, 0.5 when 0).
  - `inferTreatment withholds below 50 identities` and `withholds occurrence below 5 conversions`.
  - `inferTreatment flips chanceToWin for lowerIsBetter` (= 1 − unflipped).
  - `srmPValue` for `[50,50]` → 1; for `[600,400]` with `[0.5,0.5]` → Python value; `null` for one arm / zero total.
- [ ] **Step 3: Run** `npx vitest run packages/stats` → FAIL (module missing).
- [ ] **Step 4: Implement** `packages/stats/src/index.ts` as a direct port of `stats.py` (delta-method SE: `tVar/(tN·cMean²) + tMean²·cVar/(cN·cMean⁴)`; chi-squared survival via the erfc/exp recurrence). Normal CDF via an `erf` implementation accurate to 1e-12 (e.g. W. J. Cody rational approximation or `0.5·erfc(−x/√2)` with a high-precision erfc).
- [ ] **Step 5: Run** `npx vitest run packages/stats` → PASS; `npm run typecheck` → no errors.
- [ ] **Step 6: Commit** `feat(stats): port Flagsmith Bayesian engine to TypeScript`.

### Task 2: `@toolsmith/mcp` — copy bundles and tool definitions

**Files:**
- Create: `packages/mcp/package.json` (deps `@modelcontextprotocol/sdk@1.32.2`, `zod@^4`; peer `@flagsmith/nodejs@^9.1.0`), `packages/mcp/src/copy.ts`, `packages/mcp/src/tool.ts`, `packages/mcp/src/outcome.ts`
- Test: `packages/mcp/src/copy.test.ts`, `packages/mcp/src/tool.test.ts`

**Interfaces:**
- Produces:
  - `interface ToolListing { name: string; description: string; inputSchema: { type: 'object'; properties: Record<string, JsonSchema>; required?: string[]; additionalProperties?: boolean } }`
  - `interface ToolCopy { description?: string; params?: Record<string, string> }`; `interface CopyBundle { version: 1; tools: Record<string, ToolCopy> }`
  - `MAX_COPY_CHARS = 20000`
  - `parseCopyBundle(raw: unknown): { bundle: CopyBundle; warnings: string[] }` — accepts a JSON string or object; never throws; invalid → `{version:1,tools:{}}` + warning.
  - `applyCopy(base: ToolListing[], bundle: CopyBundle): { tools: ToolListing[]; warnings: string[] }` — overrides description and `properties[p].description`; unknown tool/param → warning; never mutates `base`.
  - `type ToolResult = { ok: true; data: unknown } | { ok: false; message: string }`
  - `interface ToolDefinition<C> { name: string; description: string; input: z.ZodObject; handler(args: any, ctx: ToolContext<C>): ToolResult | Promise<ToolResult> }`; `interface ToolContext<C> { identity: string; variant: string; context: C }`
  - `defineTool<C, S extends z.ZodObject>(def: { name; description; input: S; handler(args: z.infer<S>, ctx: ToolContext<C>) }): ToolDefinition<C>`
  - `toListing(def: ToolDefinition<unknown>): ToolListing` — `z.toJSONSchema(def.input)` with `$schema` removed, `additionalProperties: false`.
  - `type Outcome = 'ok' | 'invalid_arguments' | 'rejected' | 'unknown_tool' | 'exception'`; `describeZodError(error: z.ZodError): string` — e.g. `Invalid arguments: amount: expected integer, received string`.

- [ ] **Step 1: Write failing tests:**
  - `parses a valid bundle from a JSON string` (tools/description/params preserved, no warnings).
  - `invalid JSON yields empty bundle and a warning`; `wrong version yields empty bundle and a warning`; `non-string description is dropped with a warning`; `bundle over 20000 chars is rejected with a warning`.
  - `applyCopy overrides tool and param descriptions`; `applyCopy leaves base untouched` (deep-equal snapshot of base before/after); `unknown tool and unknown param produce warnings`.
  - `toListing emits object schema with required fields and additionalProperties false` (for a schema with `order_id: z.string()`, optional `line_id`).
  - `describeZodError names the field` (parse `{amount:"12.50"}` against `{amount: z.number().int()}` → message contains `amount`).
- [ ] **Step 2: Run** `npx vitest run packages/mcp` → FAIL.
- [ ] **Step 3: Implement** `copy.ts`, `tool.ts`, `outcome.ts`.
- [ ] **Step 4: Run** `npx vitest run packages/mcp` → PASS; typecheck clean.
- [ ] **Step 5: Commit** `feat(mcp): copy bundles, tool definitions, outcome classification`.

### Task 3: `@toolsmith/mcp` — per-session server with Flagsmith copy and events

**Files:**
- Create: `packages/mcp/src/toolsmith.ts`, `packages/mcp/src/index.ts` (re-exports Tasks 2–3)
- Test: `packages/mcp/src/toolsmith.test.ts` (uses `InMemoryTransport.createLinkedPair()` + SDK `Client`)

**Interfaces:**
- Consumes: Task 2 exports.
- Produces:
  - `interface FlagsmithLike { getExperimentFlag(feature: string, identifier: string, traits?: Record<string, string | number | boolean>): Promise<{ value: unknown; variant?: string; experiment?: { inExperiment: boolean } }>; trackEvent(event: string, opts: { identifier: string; value?: number; metadata?: Record<string, unknown> }): void }`
  - `type ToolsmithEvent = { type: 'session.copy'; identity: string; variant: string; inExperiment: boolean; traits: Record<string, string | number | boolean>; warnings: string[]; at: number } | { type: 'tool.call'; identity: string; variant: string; tool: string; outcome: Outcome; message?: string; args: unknown; durationMs: number; at: number }`
  - `interface ToolsmithOptions<C> { flagsmith: FlagsmithLike | null; flag: string; tools: ToolDefinition<C>[]; observer?: (e: ToolsmithEvent) => void; flagTimeoutMs?: number /* 3000 */; logger?: Pick<Console, 'warn'> }`
  - `interface SessionOptions<C> { identity: string; traits?: Record<string, string | number | boolean>; context: C; resolved?: ResolvedCopy }`
  - `interface ResolvedCopy { variant: string; inExperiment: boolean; tools: ToolListing[]; warnings: string[] }`
  - `class Toolsmith<C> { constructor(o: ToolsmithOptions<C>); resolveCopy(identity: string, traits: Record<string, string | number | boolean>): Promise<ResolvedCopy>; createServer(info: { name: string; version: string }, s: SessionOptions<C>): Server }` — `createServer` exposes the session's resolved copy via `getSessionCopy(server): ResolvedCopy | undefined` (exported helper) so hosts can cache it per identity.
  - Event names sent to Flagsmith: `tool_call` (every call) and `tool_error` (outcome ≠ ok), metadata `{ tool, outcome, variant }`.

Behaviour: first `tools/list` → if `s.resolved` given use it, else `resolveCopy` with traits merged from `getClientVersion()` (`client_name`, `client_version`); cache on the server; later lists reuse it. `resolveCopy` races `getExperimentFlag` against `flagTimeoutMs`; on rejection/timeout → base listings, variant `fallback`, `inExperiment:false`, warning. `tools/call` → unknown tool → `isError` text `Unknown tool: <name>`; zod failure → `invalid_arguments` with `describeZodError`; handler `{ok:false}` → `rejected`; throw → `exception` with `Internal error`; ok → `content: [{type:'text', text: JSON.stringify(data, null, 2)}]`. If a call arrives before any list, resolve copy first (variant is still recorded).

- [ ] **Step 1: Write failing tests** with a fake Flagsmith recording calls:
  - `lists tools with the variant copy from the flag` (fake returns guided bundle + variant `guided` → description equals guided text; observer got `session.copy` with variant `guided`).
  - `evaluates the flag once per session` (two `listTools` → one `getExperimentFlag` call).
  - `passes client info as traits` (fake receives `client_name: 'test-client'`).
  - `falls back when flagsmith rejects` and `falls back on timeout` (`flagTimeoutMs: 50`, fake never resolves → variant `fallback`, base descriptions, resolves < 1 s).
  - `uses provided resolved copy without calling flagsmith`.
  - `records tool_call and tool_error events with metadata` (ok call → 1 `tool_call`; invalid call → `tool_call` + `tool_error` with `{tool, outcome:'invalid_arguments', variant}`).
  - `classifies invalid, rejected, unknown and exception outcomes` (one tool per path; `isError` true for all non-ok).
  - `wrong-typed and extra args are invalid_arguments naming the field` (`{amount:"12.50", extra:1}`).
  - `works with flagsmith null` (variant `fallback`, no throw).
- [ ] **Step 2: Run** `npx vitest run packages/mcp/src/toolsmith.test.ts` → FAIL.
- [ ] **Step 3: Implement** `toolsmith.ts` with `Server` + `setRequestHandler(ListToolsRequestSchema | CallToolRequestSchema)`, capabilities `{ tools: {} }`.
- [ ] **Step 4: Run** `npx vitest run packages/mcp` → PASS; typecheck clean.
- [ ] **Step 5: Commit** `feat(mcp): per-session Flagsmith-driven tool copy with outcome events`.

### Task 4: ShopDesk domain, tools and copy variants

**Files:**
- Create: `apps/shopdesk/package.json` (name `@toolsmith/shopdesk`, deps workspace `@toolsmith/mcp`, `@toolsmith/stats`, `express@5`, `@flagsmith/nodejs@9.3.0`, `zod@^4`; `exports` `./types` → `src/server/types.ts`, `./tasks` → `src/tasks/index.ts`)
- Create: `apps/shopdesk/src/domain/{types,seed,store,tools,copy}.ts`, `apps/shopdesk/copy/control.json`, `apps/shopdesk/copy/guided.json`
- Test: `apps/shopdesk/src/domain/store.test.ts`, `apps/shopdesk/src/domain/tools.test.ts`, `apps/shopdesk/src/domain/copy.test.ts`

**Interfaces:**
- Produces:
  - Types: `OrderStatus = 'processing' | 'shipped' | 'delivered' | 'cancelled'`; `RefundReason = 'damaged' | 'not_delivered' | 'wrong_item' | 'changed_mind'`; `Customer {id, name, email, city}`; `OrderLine {id, sku, name, qty, unitPrice}`; `Address {line1, city, postalCode, countryCode}`; `Order {id, customerId, placedAt, status, lines, shipping, refunded}`; `StoreData {customers, orders}`; `Mutation = {kind:'refund'; orderId; lineId?: string; amount; reason} | {kind:'address'; orderId; address: Address} | {kind:'credit'; customerId; amount; expiresOn} | {kind:'escalation'; orderId?: string; summary}`.
  - `TODAY = '2026-11-26'`; `seedData(): StoreData` — deterministic (mulberry32 seed `20261126`), 40 customers (Indian and international names, unique full names, emails), 120 orders spread over Aug–Nov 2026 with mixed statuses (≥ 15 of each status), 1–4 lines each, prices ₹99–₹9,999 in paise.
  - `class Store { constructor(data: StoreData); readonly mutations: Mutation[]; findCustomers(query): Customer[]; listOrders(customerId, status?): OrderSummary[]; getOrder(orderId): Order | undefined; refund(input): Result<RefundReceipt>; updateAddress(input): Result<Order>; issueCredit(input): Result<Credit>; escalate(input): Result<Ticket> }` with `type Result<T> = { ok: true; value: T } | { ok: false; message: string }`.
  - Rules: refund needs status `delivered`, or `shipped` with reason `not_delivered`; cancelled/processing → rejected ("…use escalate_to_human"); amount ≤ refundable balance (order total or line total minus refunded); `line_id` must belong to the order. Address only for `processing`; country code must be one of a fixed ISO alpha-2 list. Credit: amount 1–1,000,000 paise, `expires_on` after `TODAY`, ≤ 365 days ahead.
  - `type ShopdeskContext = { store: Store }`; `createShopdeskTools(): ToolDefinition<ShopdeskContext>[]` for the 7 tools in spec §5.2 with zod contracts: ids by regex (`^CUS-\d{4}$`, `^ORD-\d{5}$`, `^LI-\d+$`), `amount: z.number().int().positive()`, `reason: z.string()` validated in handler (so free text → `rejected` with allowed values listed), `country_code: z.string()` checked in store, `expires_on: z.string()` checked as `YYYY-MM-DD`.
  - Tool descriptions in code = control copy. `loadCopy(name: 'control' | 'guided'): CopyBundle` reads `apps/shopdesk/copy/<name>.json`.
  - Copy requirements: `control.json` = one-line descriptions and bare param descriptions (e.g. refund_order "Refund an order.", amount "Refund amount"). `guided.json` covers every tool and param with purpose, when to use / not use, prerequisites, units with an example (₹125.50 → 12550), allowed values, format examples (`IN`, `2026-12-31`), and recovery hints; each tool's description ≤ 900 chars.

- [ ] **Step 1: Write failing tests:**
  - `seedData is deterministic` (two calls deep-equal) and `has every status at least 15 times`.
  - Store rules: `refunds a delivered order line`, `rejects refund over refundable balance`, `rejects refund on cancelled order with escalation hint`, `allows not_delivered refund on shipped order`, `updateAddress only for processing`, `rejects country name instead of code`, `issueCredit rejects past and malformed dates`, `mutations record only successful changes`.
  - Tools: `refund_order rejects free-text reason listing allowed values`, `refund_order amount "12.50" is invalid_arguments` (via `@toolsmith/mcp` validation path: call `def.input.safeParse`), `find_customer matches by email and partial name`.
  - Copy: `both bundles cover every tool and param` (keys equal to `createShopdeskTools()` names/params), `guided bundle fits 20000 chars`, `parseCopyBundle reports no warnings for both`.
- [ ] **Step 2: Run** `npx vitest run apps/shopdesk/src/domain` → FAIL.
- [ ] **Step 3: Implement** types, seed, store, tools, copy files.
- [ ] **Step 4: Run** → PASS; typecheck clean.
- [ ] **Step 5: Commit** `feat(shopdesk): domain, tools and control/guided copy`.

### Task 5: ShopDesk task suite and verifiers

**Files:**
- Create: `apps/shopdesk/src/tasks/templates.ts`, `apps/shopdesk/src/tasks/index.ts`
- Test: `apps/shopdesk/src/tasks/tasks.test.ts`

**Interfaces:**
- Consumes: Task 4 `seedData`, `Store`, `Mutation`, `TODAY`.
- Produces:
  - `interface TaskInstance { templateId: string; seed: number; title: string; prompt: string; expected: ExpectedOutcome }`; `ExpectedOutcome = { mutations: Mutation[]; forbid?: Mutation['kind'][] }`
  - `interface Verdict { pass: boolean; reasons: string[] }`
  - `TASK_TEMPLATES: { id: string; title: string }[]` (10 templates: `refund-damaged-line`, `goodwill-partial-refund`, `refund-undelivered`, `refund-wrong-item`, `address-change-country-name`, `address-change-shipped-escalate`, `store-credit-end-of-next-month`, `store-credit-by-email`, `cancelled-refund-escalate`, `refund-by-order-date`).
  - `createTask(templateId: string, seed: number): TaskInstance` — deterministic; picks entities from `seedData()` that make the template valid; prompt written as a customer-support request in natural language (amounts in rupees, e.g. "₹249.50"; dates relative to today where the template says so; country as a name).
  - `drawTask(seed: number): TaskInstance` — uniform over templates.
  - `verifyTask(task: TaskInstance, mutations: Mutation[]): Verdict` — pass iff every expected mutation appears exactly once (amount, reason, ids, address fields, dates exactly equal; escalation needs only kind + orderId when given), no forbidden kinds, and no other refund/address/credit mutations.

- [ ] **Step 1: Write failing tests:**
  - `createTask is deterministic` for every template (same seed → equal instance).
  - `every template has a solvable expected outcome` — apply `task.expected.mutations` through a fresh `Store` (using the store API) and assert each succeeds, then `verifyTask` → pass. Run for seeds 1..25 per template.
  - Typical mistakes fail: `rupees instead of paise fails` (amount/100), `wrong reason fails`, `refund instead of escalation fails` (cancelled template), `country name instead of code cannot pass` (store rejects → no mutation → verdict fail), `extra refund on another order fails`.
  - `drawTask covers all templates` over 1,000 seeds (every id appears).
- [ ] **Step 2: Run** `npx vitest run apps/shopdesk/src/tasks` → FAIL.
- [ ] **Step 3: Implement** templates + verifier.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(shopdesk): verifiable support task suite`.

### Task 6: ShopDesk HTTP server — sessions, identity, completion, live stats, SSE

**Files:**
- Create: `apps/shopdesk/src/server/{types,registry,live-stats,events,app}.ts`, `apps/shopdesk/src/main.ts`, `.env.example`
- Test: `apps/shopdesk/src/server/app.test.ts` (real HTTP on port 0 with SDK `Client` + `StreamableHTTPClientTransport`; fake Flagsmith)

**Interfaces:**
- Consumes: Tasks 3–5.
- Produces (in `server/types.ts`, shared with dashboard):
  - `interface VariantSummary { variant: string; sessions: number; completed: number; successes: number; toolCalls: number; toolErrors: number; tokens: number; successRate: number | null; errorsPerSession: number | null; callsPerSession: number | null; tokensPerSession: number | null; live: Record<'task_success' | 'tool_error' | 'tool_call' | 'agent_tokens', Inference | null> }`
  - `interface SessionView { identity: string; runId?: string; variant: string; model?: string; client?: string; taskId?: string; taskTitle?: string; calls: { tool: string; outcome: Outcome; message?: string; at: number }[]; verdict?: Verdict; tokens?: number; startedAt: number; endedAt?: number }`
  - `interface FailureMode { variant: string; tool: string; outcome: Outcome; message: string; count: number }`
  - `interface LiveSnapshot { flag: string; variants: VariantSummary[]; sessions: SessionView[] /* latest 60 */; failureModes: FailureMode[]; copies: Record<string, CopyBundle>; warnings: string[] }`
  - `type StreamMessage = { type: 'snapshot'; data: LiveSnapshot } | { type: 'session'; data: SessionView }`
  - `createShopdeskApp(deps: { toolsmith: Toolsmith<ShopdeskContext>; flagsmith: FlagsmithLike | null; copies: Record<string, CopyBundle>; logPath?: string }): { app: Express; stats: LiveStats; close(): Promise<void> }` (Task 9 adds an optional `experiment` dependency)
  - Routes: `POST|GET|DELETE /mcp` (stateful Streamable HTTP; new `Store(seedData())` per MCP session; identity per Global Constraints; per-identity cache of `ResolvedCopy` passed as `resolved` so reconnects keep the variant), `POST /api/runs/:runId/complete` body `{ taskId, seed, model?, provider?, tokens?: { input: number; output: number }, turns?: number }` → verifies against that identity's store mutations, emits `task_success` (pass only) and `agent_tokens` (value = input+output) once; returns `{ identity, variant, verdict }`; second call → 200 with the stored result and no new events; unknown run → 404. `GET /api/snapshot` → `LiveSnapshot`; `GET /api/stream` → SSE `StreamMessage` (snapshot on connect, then `session` updates and a snapshot every 2 s while changing). Static `apps/shopdesk/public`.
  - `LiveStats.snapshot()` computes `live` with `@toolsmith/stats` (`task_success` occurrence/up, `tool_error` count/down, `tool_call` count/down, `agent_tokens` sum/down; control = `control`, treatment = each other variant; `fallback` excluded from inference).
  - Each completed session appended as one JSON line to `logPath` (default `data/sessions.jsonl`); on start, lines are replayed into `LiveStats`.

- [ ] **Step 1: Write failing tests:**
  - `serves tools over streamable http with flag copy` (client lists 7 tools; `refund_order` description equals guided text when fake returns guided).
  - `each session has an isolated store` (session A refunds order X; session B `get_order` X shows nothing refunded).
  - `reconnect keeps variant` (two sessions with the same `x-agent-id` → fake `getExperimentFlag` called once; both see same copy).
  - `complete verifies the task and emits task_success once` (scripted correct calls for a `goodwill-partial-refund` task → verdict pass; second complete → same verdict, `task_success` count still 1; `agent_tokens` value = 1500 for `{input:1000, output:500}`).
  - `complete fails a wrong solution` (amount in rupees → verdict fail, no `task_success`).
  - `unknown run returns 404`.
  - `snapshot aggregates per variant` and `failure modes group by tool, outcome and message`.
  - `replays the session log on start`.
- [ ] **Step 2: Run** `npx vitest run apps/shopdesk/src/server` → FAIL.
- [ ] **Step 3: Implement** server modules and `main.ts` (env: `FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_API_URL`, `FLAGSMITH_EVENTS_URL`, `TOOLSMITH_FLAG`, `PORT`, plus admin vars used in Task 9; Flagsmith client `new Flagsmith({ environmentKey, apiUrl, enableEvents: true, eventProcessorConfig: { eventsApiUrl, flushInterval: 2000 } })`; graceful shutdown calls `flagsmith.close()`).
- [ ] **Step 4: Run** → PASS; `npm run typecheck` clean; `npx tsx apps/shopdesk/src/main.ts` without Flagsmith env starts and logs "Flagsmith not configured — serving base copy".
- [ ] **Step 5: Commit** `feat(shopdesk): MCP HTTP server with sessions, verification and live stats`.

### Task 7: `@toolsmith/flagsmith-admin` — Admin/Experimentation client, setup, ship, results

**Files:**
- Create: `packages/flagsmith-admin/package.json`, `src/{types,client,results,setup,ship,state,index}.ts`
- Test: `src/client.test.ts`, `src/results.test.ts`, `src/setup.test.ts` (fetch mocked with a recorded-route fake)

**Interfaces:**
- Produces:
  - `class FlagsmithApiError extends Error { status: number; body: unknown; retryAfterSeconds?: number }`
  - `class FlagsmithAdmin { constructor(o: { apiUrl: string /* ends with /api/v1/ */; apiKey: string; fetch?: typeof fetch }); request<T>(method, path, body?): Promise<T>` plus: `listProjects()`, `listEnvironments(projectId)`, `listWarehouseConnections(envKey)`, `createWarehouseConnection(envKey, body)`, `listFeatures(projectId, search?)`, `createFeature(projectId, body)`, `listMvOptions(projectId, featureId)`, `createMvOption(projectId, featureId, body)`, `updateMvOption(projectId, featureId, optionId, body)`, `listMetrics(envKey)`, `createMetric(envKey, body)`, `listExperiments(envKey)`, `getExperiment(envKey, id)`, `createExperiment(envKey, body)`, `startExperiment/completeExperiment(envKey, id)`, `refreshResults(envKey, id): Promise<{ accepted: true } | { accepted: false; retryAfterSeconds: number }>`, `getResults(envKey, id): Promise<ExperimentResults | null>`, `getFlag(envKey, featureId)`, `patchFlag(envKey, featureId, body)` (uses `/api/__future__/` derived from `apiUrl`), `listFeatureStates(envKey, featureId)`, `updateFeatureState(envKey, featureStateId, body)`. Header `Authorization: Api-Key <key>`; JSON; non-2xx → `FlagsmithApiError` (429 parses `Retry-After`/`detail`).
  - `interface ExperimentSetupSpec { projectId: number; environmentKey: string; flag: string; copies: { control: string; variants: { key: string; value: string }[] }; experimentName: string; hypothesis: string; metrics: { name: string; event: string; aggregation: Aggregation; direction: 'up' | 'down' | 'informational'; expected: 'increase' | 'decrease' | 'not_increase' | 'not_decrease' }[]; rolloutPercentage: number; selfHosted: boolean }`
  - `interface SetupState { apiUrl: string; projectId: number; environmentKey: string; featureId: number; flag: string; optionIds: Record<string, number>; metricIds: Record<string, number>; experimentId: number }`
  - `setupExperiment(admin, spec): Promise<SetupState>` — idempotent (reuses feature by name, options by key, metrics by name, an active experiment on the feature; updates option values only when no experiment is running).
  - `interface ResultsView { asOf: string | null; srmPValue: number | null; srmWarning: boolean; metrics: { metricId: number; name: string; event: string; aggregation: Aggregation; direction: string; variants: { key: string; n: number; value: number | null; lift: number | null; ciLow: number | null; ciHigh: number | null; chanceToWin: number | null; collecting: boolean }[] }[]; recommendation: { variant: string; chanceToWin: number } | null }`; `interpretResults(results: ExperimentResults | null, metrics: Metric[], primaryMetricId: number): ResultsView` (value = mean per identity; recommendation when primary chance ≥ 0.95 and no guardrail chance ≤ 0.05).
  - `interface ShipReport { variant: string; steps: { call: string; ok: boolean; detail?: string }[] }`; `shipWinner(admin, state: SetupState, variantKey: string): Promise<ShipReport>` — sequence settled in Task 8 Step 6.
  - `readState(path): SetupState | null`, `writeState(path, state)`.

- [ ] **Step 1: Write failing tests:**
  - `sends Api-Key auth and JSON` (fake asserts header `Api-Key k` and path `environments/env/experiments/`).
  - `refreshResults reports throttling` (429 `{detail}` + `Retry-After: 120` → `{accepted:false, retryAfterSeconds:120}`).
  - `patchFlag uses the __future__ base` (`http://x/api/v1/` → `http://x/api/__future__/environments/e/features/7/`).
  - `interpretResults maps metric names and collecting states` (payload fixture with `inference.guided = null` → `collecting:true`).
  - `interpretResults recommends guided at 0.97 with healthy guardrails` and `withholds recommendation when a guardrail is confidently worse`.
  - `setupExperiment creates everything on an empty project` (fake route table; asserts creation order warehouse→feature→option→metrics→experiment→start and body fields per spec §7) and `setupExperiment is idempotent` (second run against the populated fake makes no POST requests).
- [ ] **Step 2: Run** `npx vitest run packages/flagsmith-admin` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS; typecheck clean.
- [ ] **Step 5: Commit** `feat(admin): typed Flagsmith experimentation client with setup and results`.

### Task 8: Self-hosted stack + `toolsmith` CLI, verified live

**Files:**
- Create: `infra/flagsmith/docker-compose.yml` (upstream services; `EXPERIMENTATION_ENABLED: 'true'`, `ENVIRONMENT: production`, ports 8000), `apps/cli/package.json`, `apps/cli/src/{main,config,bootstrap}.ts`; root scripts `stack:up`, `stack:down`, `toolsmith`
- Modify: `packages/flagsmith-admin/src/ship.ts` (final sequence), its test.

**Interfaces:**
- Consumes: Task 7.
- Produces: commands `toolsmith bootstrap-local` (signup `POST /api/v1/auth/users/` → token; create organisation, project `ShopDesk`, environment `Production`, organisation API key; write `.env` with `FLAGSMITH_ADMIN_API_URL`, `FLAGSMITH_ADMIN_KEY`, `FLAGSMITH_ENVIRONMENT_KEY`, `FLAGSMITH_API_URL=http://localhost:8000/api/v1/`, `FLAGSMITH_EVENTS_URL=http://localhost:8000/api/`, `FLAGSMITH_PROJECT_ID`), `toolsmith setup` (reads `.env` + copy files → `setupExperiment` → `.toolsmith/state.json`), `toolsmith status` (prints `ResultsView` table), `toolsmith ship <variant> [--yes]`.

- [ ] **Step 1:** `npm run stack:up`; wait for `curl -s http://localhost:8000/health` → 200.
- [ ] **Step 2:** Implement `bootstrap-local`; run it → `.env` written; `curl -H "Authorization: Api-Key $KEY" http://localhost:8000/api/v1/projects/` lists `ShopDesk`. Fix any endpoint/field mismatch in Task 7 code (and its tests) found here.
- [ ] **Step 3:** Implement `setup`; run → experiment `running`; `GET …/experiments/{id}/` shows two variants 50/50 and four metrics.
- [ ] **Step 4:** Implement `status`; run → shows "collecting data".
- [ ] **Step 5:** Plumbing check with the SDK: script `apps/cli/src/dev/probe.ts` evaluates `getExperimentFlag` for 20 identities and sends one `tool_call` each → variants split roughly evenly; `GET warehouse-connections/{id}/` shows events received.
- [ ] **Step 6:** Settle ship on a throwaway experiment (second flag `toolsmith_ship_probe`): try `complete` → future `patchFlag` environment default (winner weight 100) → evaluate 20 new identities; if any still get control, update the rollout override via `listFeatureStates` + `updateFeatureState` (winner 100%) and re-evaluate. Encode the working sequence in `shipWinner` and its test (`shipWinner runs the verified sequence`).
- [ ] **Step 7:** Commit `feat(cli): self-hosted stack, bootstrap, setup, status and ship`.

### Task 9: Server experiment endpoints

**Files:**
- Create: `apps/shopdesk/src/server/experiment.ts`
- Modify: `apps/shopdesk/src/server/app.ts`, `apps/shopdesk/src/main.ts`, `apps/shopdesk/src/server/types.ts`
- Test: `apps/shopdesk/src/server/experiment.test.ts`

**Interfaces:**
- Consumes: Task 7 (`FlagsmithAdmin`, `interpretResults`, `shipWinner`, `readState`).
- Produces: `class ExperimentService { constructor(admin: FlagsmithAdmin, state: SetupState, opts: { dashboardUrl: string }); view(): Promise<ExperimentView>; refresh(): Promise<{ accepted: boolean; retryAfterSeconds?: number }>; ship(variant: string): Promise<ShipReport> }`; `interface ExperimentView { id: number; name: string; status: string; hypothesis: string; flag: string; dashboardLink: string; results: ResultsView; fetchedAt: number }` (cached 15 s). Routes: `GET /api/experiment`, `POST /api/experiment/refresh`, `POST /api/experiment/ship` body `{ variant, confirm: true }` (400 without `confirm: true`; 409 if not running).

- [ ] **Step 1: Write failing tests:** `ship requires confirm` (400), `ship calls shipWinner with variant` (fake service), `refresh surfaces throttling` (`{accepted:false, retryAfterSeconds}`), `experiment view is cached`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS; live check: `curl localhost:3030/api/experiment` returns the running experiment.
- [ ] **Step 5: Commit** `feat(shopdesk): experiment results and approved ship endpoints`.

### Task 10: Agent runner

**Files:**
- Create: `apps/runner/package.json` (deps `@anthropic-ai/sdk@1.6.0`, `@modelcontextprotocol/sdk@1.32.2`, workspace `@toolsmith/shopdesk`), `apps/runner/src/{main,session,mcp,pool}.ts`, `apps/runner/src/providers/{types,anthropic,openai,claude-code,scripted}.ts`
- Test: `apps/runner/src/session.test.ts`, `apps/runner/src/pool.test.ts`, `apps/runner/src/providers/openai.test.ts` (mocked fetch), `apps/runner/src/providers/anthropic.test.ts` (mocked client)

**Interfaces:**
- Consumes: `createTask/drawTask` (`@toolsmith/shopdesk/tasks`), server routes from Task 6.
- Produces:
  - `interface ToolSpec { name: string; description: string; inputSchema: object }`; `interface ToolCall { id: string; name: string; args: unknown }`; `interface AgentTurn { text?: string; toolCalls: ToolCall[]; done: boolean }`; `interface Usage { input: number; output: number }`
  - `interface LoopProvider { kind: 'loop'; id: string; model: string; start(system: string, tools: ToolSpec[], user: string): Promise<AgentTurn>; continue(results: { id: string; content: string; isError: boolean }[]): Promise<AgentTurn>; usage(): Usage }` (one instance per session via factory `(model) => LoopProvider`)
  - `interface ExternalProvider { kind: 'external'; id: 'claude-code'; model: string; run(o: { serverUrl: string; runId: string; prompt: string; system: string }): Promise<{ usage: Usage; turns: number; text: string }> }`
  - `SYSTEM_PROMPT` (one constant for all sessions: ShopDesk support operations agent, INR, today `2026-11-26` Asia/Kolkata, act with tools, finish with a one-paragraph summary).
  - `runSession(o: { serverUrl: string; provider: LoopProvider | ExternalProvider; task: TaskInstance; maxTurns: number /* 12 */ }): Promise<SessionReport>` with `SessionReport { runId; model; provider; taskId; seed; verdict; variant; turns; usage; error?: string }`.
  - `runPool<T>(items: T[], concurrency: number, worker: (t: T, i: number) => Promise<void>): Promise<void>`.
  - CLI: `npm run agents -- --server http://localhost:3030 --sessions 300 --concurrency 6 --models anthropic:claude-haiku-5-5,openai:<model>,claude-code:haiku --max-turns 12 --log data/runs.jsonl` (models round-robin). Env: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`.
  - Claude Code provider: writes a temp MCP config `{ mcpServers: { shopdesk: { type: 'http', url: '<server>/mcp', headers: { 'x-agent-id': runId, 'x-agent-model': 'claude-code:<model>' } } } }`, runs `claude -p <prompt> --mcp-config <file> --strict-mcp-config --allowedTools mcp__shopdesk__* --output-format json --model <model> --append-system-prompt <SYSTEM_PROMPT>`, parses usage.
  - Retries: provider 429/5xx → exponential backoff (1 s, 2 s, 4 s, max 5 tries); MCP tool errors are passed back to the model as tool results with `isError`.

- [ ] **Step 1: Write failing tests:**
  - `session runs a scripted agent to a passing verdict` (in-process ShopDesk app from Task 6 on port 0; scripted provider performs the expected calls; report verdict pass, variant reported by server).
  - `session stops at maxTurns and reports failure` (scripted provider that loops).
  - `tool errors are returned to the model` (scripted provider sends bad amount then corrects; second call succeeds; verdict pass).
  - `openai provider maps tool calls and results` (mocked `/chat/completions` returning `tool_calls`; asserts request has `tools[].function.parameters` and follow-up `role: 'tool'` messages).
  - `anthropic provider maps tool_use blocks` (mocked client; asserts `tool_result` blocks with `is_error`).
  - `runPool respects concurrency` (max in-flight = 3 for 10 items).
- [ ] **Step 2: Run** `npx vitest run apps/runner` → FAIL. **Step 3: Implement** (read the `claude-api` skill before writing `anthropic.ts`). **Step 4: Run** → PASS; typecheck clean.
- [ ] **Step 5: Commit** `feat(runner): real-agent traffic runner with Anthropic, OpenAI-compatible and Claude Code providers`.

### Task 11: Mission Control dashboard

**Files:**
- Create: `apps/dashboard/{package.json,index.html,vite.config.ts}`, `apps/dashboard/src/{main.tsx,App.tsx,api.ts,format.ts,styles.css}`, `apps/dashboard/src/components/{Header,VariantCards,ResultsPanel,SessionFeed,FailureModes,CopyDiff,ShipDialog}.tsx`
- Test: `apps/dashboard/src/format.test.ts`

**Interfaces:**
- Consumes: `LiveSnapshot`, `StreamMessage`, `ExperimentView` types (`@toolsmith/shopdesk/types`); routes from Tasks 6 and 9.
- Produces: `vite build` output in `apps/shopdesk/public`; dev proxy `/api` → `http://localhost:3030`.
- `format.ts`: `pct(x: number | null): string` (`0.734 → "73.4%"`, null → "—"), `signedPct(x)` (`0.25 → "+25.0%"`), `interval(lo, hi)` (`"−3.1% … +12.4%"`), `chance(x)` (`0.971 → "97.1%"`).
- Behaviour per spec §5.5; Ship button enabled only when `results.recommendation` exists (override checkbox otherwise); dialog lists the steps `shipWinner` will run and requires ticking "I approve" before POST with `confirm: true`; shows `ShipReport`.

- [ ] **Step 1: Write failing tests** for `format.ts` (values above, `null` handling, negative zero shown as `0.0%`).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** format + UI (load the `frontend-design` and `dataviz` skills before writing components).
- [ ] **Step 4: Verify:** `npx vitest run apps/dashboard` PASS; `npm run dashboard:build` succeeds; with ShopDesk running, open `http://localhost:3030` in the browser and confirm live updates during a smoke run (screenshot).
- [ ] **Step 5: Commit** `feat(dashboard): Mission Control live experiment UI`.

### Task 12: End-to-end verification on self-hosted Flagsmith

- [ ] **Step 1:** `npm run stack:up` → `npm run toolsmith -- setup` → `npm run shopdesk` → dashboard shows experiment running.
- [ ] **Step 2:** Plumbing smoke on a separate throwaway flag/experiment (`--flag toolsmith_smoke`): 120 scripted sessions → Flagsmith results refresh → `toolsmith status` shows inference rows (proves exposures + events + results pipeline). Delete/complete the smoke experiment afterwards.
- [ ] **Step 3:** Real-client proof: 2 Claude Code headless sessions via the runner against the real experiment → sessions appear with variant and verdict; events reach Flagsmith.
- [ ] **Step 4:** `npm test` all green; `npm run typecheck` clean. Record outputs in `docs/verification.md`.
- [ ] **Step 5: Commit** `test: end-to-end verification on self-hosted Flagsmith`.

### Task 13: Docs and submission kit

**Files:** `README.md`, `docs/demo-script.md`, `docs/submission.md`, `docs/architecture.svg` (or Mermaid in README), `LICENSE` (MIT)

- [ ] **Step 1:** README: problem (paper numbers verbatim from spec §1), what it is, 10-line library example, quick start (self-hosted and Cloud), running the real experiment (keys, cost estimate, model mix), reading results, shipping, honesty rules, repo map.
- [ ] **Step 2:** `docs/demo-script.md`: shot list per spec §11 with narration lines and exact commands.
- [ ] **Step 3:** `docs/submission.md`: track, one-liner, problem, Flagsmith usage list, impact, creativity, links placeholders.
- [ ] **Step 4:** Commit `docs: README, demo script and submission kit`.
