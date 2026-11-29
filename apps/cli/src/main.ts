import { randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import {
  DEFAULT_STATE_PATH,
  FlagsmithAdmin,
  interpretResults,
  planShip,
  readState,
  setupExperiment,
  shipWinner,
  writeState,
  type ResultsView,
  type SetupState,
} from '@toolsmith/flagsmith-admin';
import { bootstrapLocal } from './bootstrap';
import { loadEnv, updateEnvFile } from './config';
import { DEFAULT_FLAG, shopdeskExperimentSpec } from './shopdesk-experiment';

const HELP = `toolsmith — A/B test MCP tool copy with Flagsmith

Usage: npm run toolsmith -- <command> [options]

  bootstrap-local [--url http://localhost:8000] [--organisation <name>] [--project <name>] [--environment <name>]
                                                  prepare a fresh self-hosted Flagsmith and write .env
  setup [--flag ${DEFAULT_FLAG}] [--rollout 100]   create the copy flag, metrics and a running experiment
  status                                          experiment status and Flagsmith's latest results
  refresh                                         ask Flagsmith to recompute results (at most every 5 min)
  ship <variant> [--yes]                          complete the experiment and serve <variant> to everyone

  --state <path>   setup state file (default ${DEFAULT_STATE_PATH})
`;

function required(env: Record<string, string | undefined>, key: string): string {
  const value = env[key];
  if (value === undefined || value === '') throw new Error(`${key} is not set (see .env.example).`);
  return value;
}

function adminFrom(env: Record<string, string | undefined>): FlagsmithAdmin {
  return new FlagsmithAdmin({ apiUrl: required(env, 'FLAGSMITH_ADMIN_API_URL'), apiKey: required(env, 'FLAGSMITH_ADMIN_KEY') });
}

function stateOrExit(path: string): SetupState {
  const state = readState(path);
  if (state === null) throw new Error(`No ${path}; run "npm run toolsmith -- setup" first.`);
  return state;
}

export function dashboardLink(env: Record<string, string | undefined>, state: SetupState): string {
  const base = env.FLAGSMITH_DASHBOARD_URL ?? new URL(state.apiUrl).origin;
  return `${base.replace(/\/+$/, '')}/project/${state.projectId}/environment/${state.environmentKey}/experiments/${state.experimentId}`;
}

const pct = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);
const signed = (value: number | null) => (value === null ? '—' : `${value >= 0 ? '+' : ''}${(value * 100).toFixed(1)}%`);
const num = (value: number | null) => (value === null ? '—' : value >= 100 ? value.toFixed(0) : value.toFixed(3));

export function formatResults(view: ResultsView): string {
  if (view.metrics.length === 0) return 'No results yet — run "toolsmith refresh" and check again in a minute.';
  const lines = [`Results as of ${view.asOf ?? 'never'}${view.isFinal ? ' (final)' : ''}`];
  if (view.srmWarning) lines.push(`⚠ Sample ratio mismatch (p=${view.srmPValue}): traffic did not split as configured — do not act on these results.`);
  for (const metric of view.metrics) {
    lines.push('', `${metric.primary ? '★ ' : ''}${metric.name}  (${metric.aggregation}, expected ${metric.expected.replace('_', ' ')})`);
    for (const variant of metric.variants) {
      const value = metric.aggregation === 'occurrence' ? pct(variant.value) : num(variant.value);
      const detail = variant.key === 'control'
        ? 'baseline'
        : variant.collecting
          ? 'collecting data'
          : `lift ${signed(variant.lift)}  95% CI ${signed(variant.ciLow)} … ${signed(variant.ciHigh)}  chance to win ${pct(variant.chanceToWin)}`;
      lines.push(`  ${variant.key.padEnd(10)} n=${String(variant.n).padEnd(5)} ${value.padEnd(8)} ${detail}`);
    }
  }
  lines.push(
    '',
    view.recommendation
      ? `Recommendation: ship "${view.recommendation.variant}" (${pct(view.recommendation.chanceToWin)} chance to beat control on the primary metric, guardrails healthy).`
      : 'No recommendation yet.',
  );
  return lines.join('\n');
}

async function main(argv: string[]): Promise<void> {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      url: { type: 'string', default: 'http://localhost:8000' },
      flag: { type: 'string', default: DEFAULT_FLAG },
      rollout: { type: 'string', default: '100' },
      email: { type: 'string', default: 'admin@toolsmith.local' },
      organisation: { type: 'string', default: 'Toolsmith' },
      project: { type: 'string', default: 'ShopDesk' },
      environment: { type: 'string', default: 'Production' },
      yes: { type: 'boolean', default: false },
      state: { type: 'string', default: DEFAULT_STATE_PATH },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  const [command] = positionals;
  const env = loadEnv();

  switch (command) {
    case 'bootstrap-local': {
      const base = values.url.replace(/\/+$/, '');
      const password = env.FLAGSMITH_LOCAL_ADMIN_PASSWORD ?? randomBytes(12).toString('base64url');
      const result = await bootstrapLocal({
        baseUrl: base,
        email: values.email,
        password,
        organisation: values.organisation,
        project: values.project,
        environment: values.environment,
      });
      updateEnvFile({
        FLAGSMITH_ENVIRONMENT_KEY: result.environmentKey,
        FLAGSMITH_API_URL: `${base}/api/v1/`,
        FLAGSMITH_EVENTS_URL: `${base}/api/`,
        FLAGSMITH_ADMIN_API_URL: result.adminApiUrl,
        FLAGSMITH_ADMIN_KEY: result.apiKey,
        FLAGSMITH_PROJECT_ID: String(result.projectId),
        FLAGSMITH_DASHBOARD_URL: base,
        FLAGSMITH_LOCAL_ADMIN_EMAIL: values.email,
        FLAGSMITH_LOCAL_ADMIN_PASSWORD: password,
      });
      console.log(`Flagsmith ready at ${base}: project ${result.projectId}, environment ${result.environmentKey}.`);
      console.log(`Wrote .env. Dashboard login: ${values.email} (password in .env).`);
      return;
    }
    case 'setup': {
      const admin = adminFrom(env);
      const state = await setupExperiment(
        admin,
        shopdeskExperimentSpec({
          projectId: Number(required(env, 'FLAGSMITH_PROJECT_ID')),
          environmentKey: required(env, 'FLAGSMITH_ENVIRONMENT_KEY'),
          flag: values.flag,
          rolloutPercentage: Number(values.rollout),
          selfHosted: !admin.apiUrl.includes('api.flagsmith.com'),
        }),
      );
      writeState(values.state, state);
      const experiment = await admin.getExperiment(state.environmentKey, state.experimentId);
      console.log(`Experiment ${experiment.id} "${experiment.name}" is ${experiment.status}.`);
      console.log(`Flag ${state.flag} (feature ${state.featureId}) variants: control, ${Object.keys(state.optionIds).join(', ')}.`);
      console.log(`Metrics: ${Object.keys(state.metricIds).join(', ')}.`);
      console.log(`Wrote ${values.state}. Flagsmith: ${dashboardLink(env, state)}`);
      return;
    }
    case 'status': {
      const admin = adminFrom(env);
      const state = stateOrExit(values.state);
      const experiment = await admin.getExperiment(state.environmentKey, state.experimentId);
      const results = await admin.getResults(state.environmentKey, state.experimentId);
      console.log(`Experiment ${experiment.id} "${experiment.name}" — ${experiment.status}`);
      console.log(formatResults(interpretResults(results, experiment.metrics ?? [], state.metricIds[state.primaryMetric]!)));
      console.log(`\nFlagsmith: ${dashboardLink(env, state)}`);
      return;
    }
    case 'refresh': {
      const admin = adminFrom(env);
      const state = stateOrExit(values.state);
      const refresh = await admin.refreshResults(state.environmentKey, state.experimentId);
      console.log(
        refresh.accepted
          ? 'Refresh requested; Flagsmith recomputes results in the background (run "status" in a minute).'
          : `Flagsmith refreshed recently; try again in ${refresh.retryAfterSeconds}s.`,
      );
      return;
    }
    case 'ship': {
      const variant = positionals[1];
      if (variant === undefined) throw new Error('Usage: npm run toolsmith -- ship <variant> [--yes]');
      const admin = adminFrom(env);
      const state = stateOrExit(values.state);
      const experiment = await admin.getExperiment(state.environmentKey, state.experimentId);
      console.log(`Ship "${variant}" for experiment ${experiment.id} "${experiment.name}" (${experiment.status}). This will:`);
      planShip(state, variant, experiment.status).forEach((step, index) => {
        console.log(`  ${index + 1}. ${step.call}\n     ${step.purpose}`);
      });
      if (!values.yes) {
        const prompt = createInterface({ input: process.stdin, output: process.stdout });
        const answer = await prompt.question(`Type "${variant}" to approve, anything else to cancel: `);
        prompt.close();
        if (answer.trim() !== variant) {
          console.log('Not approved; nothing was changed.');
          return;
        }
      }
      const report = await shipWinner(admin, state, variant);
      for (const step of report.steps) console.log(`  ${step.ok ? '✓' : '✗'} ${step.call}`);
      console.log(`Shipped "${variant}": every identity now gets its copy. Flagsmith: ${dashboardLink(env, state)}`);
      return;
    }
    default:
      console.log(HELP);
      if (command !== undefined && !values.help) process.exitCode = 1;
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
