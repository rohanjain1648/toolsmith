import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Flagsmith } from '@flagsmith/nodejs';
import { DEFAULT_STATE_PATH, FlagsmithAdmin, readState } from '@toolsmith/flagsmith-admin';
import type { FlagsmithLike } from '@toolsmith/mcp';
import { loadCopy } from './domain/copy';
import { createShopdeskApp } from './server/app';
import { ExperimentService } from './server/experiment';

if (existsSync('.env')) process.loadEnvFile('.env');

const env = process.env;
const port = Number(env.PORT ?? 3030);
const flag = env.TOOLSMITH_FLAG ?? 'shopdesk_tool_copy';

function createFlagsmith(): Flagsmith | null {
  const environmentKey = env.FLAGSMITH_ENVIRONMENT_KEY;
  if (!environmentKey) {
    console.warn('[shopdesk] Flagsmith not configured — serving base copy (set FLAGSMITH_ENVIRONMENT_KEY).');
    return null;
  }
  return new Flagsmith({
    environmentKey,
    ...(env.FLAGSMITH_API_URL ? { apiUrl: env.FLAGSMITH_API_URL } : {}),
    enableEvents: true,
    eventProcessorConfig: {
      ...(env.FLAGSMITH_EVENTS_URL ? { eventsApiUrl: env.FLAGSMITH_EVENTS_URL } : {}),
      flushInterval: 2000,
    },
  });
}

function createExperiment(): ExperimentService | undefined {
  const state = readState(env.TOOLSMITH_STATE ?? DEFAULT_STATE_PATH);
  if (state === null || !env.FLAGSMITH_ADMIN_KEY) {
    console.warn('[shopdesk] No experiment state or FLAGSMITH_ADMIN_KEY — Flagsmith results and ship are off.');
    return undefined;
  }
  const admin = new FlagsmithAdmin({ apiUrl: env.FLAGSMITH_ADMIN_API_URL ?? state.apiUrl, apiKey: env.FLAGSMITH_ADMIN_KEY });
  return new ExperimentService(admin, state, { dashboardUrl: env.FLAGSMITH_DASHBOARD_URL ?? new URL(state.apiUrl).origin });
}

const flagsmith = createFlagsmith();
// Warm the SDK's connection so the first agent session is not served fallback copy
// by the 3 s flag timeout. Environment flags involve no identity, so no exposure.
void flagsmith?.getEnvironmentFlags().catch((error: unknown) => {
  console.warn(`[shopdesk] Flagsmith warm-up failed: ${error instanceof Error ? error.message : String(error)}`);
});
// The SDK client is used through Toolsmith's structural interface.
const flagsmithLike: FlagsmithLike | null = flagsmith;
const experiment = createExperiment();
// Keep Flagsmith's official results current: it allows one recompute per 5 minutes.
const refreshEveryMs = Number(env.TOOLSMITH_RESULTS_REFRESH_MS ?? 300_000);
const stopAutoRefresh =
  experiment !== undefined && refreshEveryMs > 0
    ? experiment.autoRefresh(refreshEveryMs, (error) =>
        console.warn(`[shopdesk] results auto-refresh failed: ${error instanceof Error ? error.message : String(error)}`),
      )
    : () => {};

const shopdesk = createShopdeskApp({
  flagsmith: flagsmithLike,
  flag,
  copies: { control: loadCopy('control'), guided: loadCopy('guided') },
  logPath: env.TOOLSMITH_LOG ?? 'data/sessions.jsonl',
  // A cold Flagsmith can take ~3 s for its first identity evaluation; agents wait at most this long.
  flagTimeoutMs: Number(env.TOOLSMITH_FLAG_TIMEOUT_MS ?? 8000),
  publicDir: fileURLToPath(new URL('../public', import.meta.url)),
  ...(experiment === undefined ? {} : { experiment }),
});

// Localhost only by default: the dashboard can ship experiments. Set HOST=0.0.0.0 to expose it deliberately.
const host = env.HOST ?? '127.0.0.1';
const server = shopdesk.app.listen(port, host, () => {
  console.log(`[shopdesk] Mission Control  http://localhost:${port}`);
  console.log(`[shopdesk] MCP endpoint     http://localhost:${port}/mcp`);
  console.log(`[shopdesk] copy flag        ${flag}${flagsmith ? '' : ' (Flagsmith off)'}`);
  if (experiment !== undefined && refreshEveryMs > 0) console.log(`[shopdesk] Flagsmith results refresh every ${Math.round(refreshEveryMs / 1000)} s`);
});

async function shutdown(): Promise<void> {
  stopAutoRefresh();
  server.close();
  await shopdesk.close();
  await flagsmith?.close();
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
