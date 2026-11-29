# Verification log

What was proven, how, and on what. Dates are IST, 2026-11-07.

## Environment

- Self-hosted Flagsmith **2.290.0** via `infra/flagsmith/docker-compose.yml` (`/version/` reports `experimentation_enabled: true`, `is_saas: false`).
- Warehouse: "Flagsmith database - Production" (`warehouse_type: postgres`, `config: {source: flagsmith_database}`), status `connected`.
- Node 22.14, `@flagsmith/nodejs` 9.3.0, `@modelcontextprotocol/sdk` 1.32.2.

## Automated tests

`npm test` → **23 files, 157 tests, all passing**; `npm run typecheck` clean.
Stats parity: `packages/stats` expected values come from an independent Python
implementation of the same formulas (`packages/stats/reference/stats_reference.py`).

## Live checks against Flagsmith

| Check | Result |
|---|---|
| `toolsmith bootstrap-local` on a fresh instance | admin, organisation, project `ShopDesk`, environment `Production`, Organisation API key; `.env` written |
| `toolsmith setup` (twice) | flag + `guided` option, 4 metrics, experiment running at 100% / 50-50; second run made no changes |
| SDK exposures + events (throwaway flag) | 20 identities enrolled (split 9/11); warehouse received 40 events |
| Ship sequence (throwaway flag) | completing alone keeps the split; editing the rollout override directly → 409 `system_segment_modification`; **pause → rollout winner 100% → complete → environment default** gives every old and new identity the winner |
| `toolsmith ship b` via CLI (throwaway flag) | cancel changes nothing; approval runs the 4 calls; 30 identities then all receive `B` |
| Plumbing smoke (throwaway flag `toolsmith_smoke`) | 120 scripted-oracle sessions (labelled `scripted:scripted`) → Flagsmith computed results: 61 / 59 identities, task_success 100% in both arms, inference rows present. Proves exposures → events → results; says nothing about copy |
| Real MCP client | 2 Claude Code headless sessions (`claude-code:haiku`) bucketed into `guided`, both tasks verified solved, events reached the warehouse |
| Dashboard | rendered in Chrome with live SSE data and Flagsmith results |

## Findings fixed during verification

- Windows kept Claude Code's temp folder busy after exit (`EBUSY`) → cleanup made best-effort.
- A cold self-hosted Flagsmith took ~3 s for its first identity evaluation, so one session got
  fallback copy → ShopDesk warms the SDK at boot and waits up to 8 s (`TOOLSMITH_FLAG_TIMEOUT_MS`).

## Clean slate

All throwaway flags, metrics and experiments were deleted. Experiment 1 (which held one probe
identity and the two Claude Code sessions) was completed and deleted; `toolsmith setup` created
**experiment 6**, which has no traffic. The reported experiment must be run with real agents.
