import { appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { parseArgs } from 'node:util';
import { createTask, drawTask, type TaskInstance } from '@toolsmith/shopdesk/tasks';
import { runPool } from './pool';
import { createAnthropicProvider } from './providers/anthropic';
import { createClaudeCodeProvider } from './providers/claude-code';
import { createOpenAIProvider } from './providers/openai';
import { createOracleProvider } from './providers/scripted';
import type { Provider } from './providers/types';
import { runSession, type SessionReport } from './session';

if (existsSync('.env')) process.loadEnvFile('.env');

const HELP = `Real-agent traffic for the ShopDesk experiment.

  npm run agents -- --sessions 300 --concurrency 6 --models anthropic:claude-opus-5-5

  --server <url>        ShopDesk base URL (default http://localhost:3030)
  --sessions <n>        sessions to run (default 20)
  --concurrency <n>     sessions in flight (default 4)
  --models <list>       comma-separated provider:model, used round-robin
                        anthropic:<model>    Claude API (ANTHROPIC_API_KEY or an ant profile)
                        openai:<model>       any OpenAI-compatible API (OPENAI_API_KEY, OPENAI_BASE_URL)
                        claude-code:<model>  Claude Code headless as a real MCP client (e.g. claude-code:haiku)
  --task <template>     run one task template instead of drawing at random
  --seed <n>            first task seed (default: time-based)
  --max-turns <n>       per-session turn cap (default 12)
  --log <path>          JSONL of session reports (default data/runs.jsonl)
  --smoke               allow the scripted test agent (plumbing checks only; never experiment data)
`;

function providerFor(spec: string, smoke: boolean, task: TaskInstance): Provider {
  const [kind, ...rest] = spec.split(':');
  const model = rest.join(':');
  switch (kind) {
    case 'anthropic':
      return createAnthropicProvider(model || 'claude-opus-5-5');
    case 'openai':
      if (!model) throw new Error('openai:<model> needs a model name');
      return createOpenAIProvider(model);
    case 'claude-code':
      return createClaudeCodeProvider(model || 'haiku');
    case 'scripted':
      if (!smoke) throw new Error('The scripted agent is for plumbing checks only; pass --smoke to use it.');
      return createOracleProvider(task);
    default:
      throw new Error(`Unknown provider "${kind}" in "${spec}"`);
  }
}

function line(report: SessionReport): string {
  const verdict = report.verdict.pass ? 'PASS' : 'fail';
  const why = report.verdict.pass ? '' : `  ${report.error ?? report.verdict.reasons[0] ?? ''}`;
  return `${verdict}  ${report.variant.padEnd(8)} ${`${report.provider}:${report.model}`.padEnd(28)} ${report.taskId.padEnd(32)} turns=${String(report.turns).padEnd(2)} tokens=${report.usage.input + report.usage.output}${why}`;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      server: { type: 'string', default: 'http://localhost:3030' },
      sessions: { type: 'string', default: '20' },
      concurrency: { type: 'string', default: '4' },
      models: { type: 'string', default: 'anthropic:claude-opus-5-5' },
      task: { type: 'string' },
      seed: { type: 'string' },
      'max-turns': { type: 'string', default: '12' },
      log: { type: 'string', default: 'data/runs.jsonl' },
      smoke: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log(HELP);
    return;
  }
  const specs = values.models.split(',').map((spec) => spec.trim()).filter(Boolean);
  specs.forEach((spec) => providerFor(spec, values.smoke, drawTask(1))); // validate early
  const sessions = Number(values.sessions);
  const firstSeed = values.seed === undefined ? Math.floor(Date.now() / 1000) : Number(values.seed);
  const tasks: TaskInstance[] = Array.from({ length: sessions }, (_, i) =>
    values.task === undefined ? drawTask(firstSeed + i) : createTask(values.task, firstSeed + i),
  );
  mkdirSync(dirname(values.log), { recursive: true });

  const reports: SessionReport[] = [];
  const runOne = async (task: TaskInstance, index: number) => {
    const report = await runSession({
      serverUrl: values.server,
      provider: providerFor(specs[index % specs.length]!, values.smoke, task),
      task,
      maxTurns: Number(values['max-turns']),
    });
    reports.push(report);
    appendFileSync(values.log, `${JSON.stringify({ ...report, at: new Date().toISOString() })}\n`);
    console.log(`${String(reports.length).padStart(4)}/${sessions}  ${line(report)}`);
  };

  console.log(`Running ${sessions} sessions (${specs.join(', ')}) against ${values.server} …`);
  // The first session runs alone: a broken key should cost one exposure, not a batch.
  await runOne(tasks[0]!, 0);
  const first = reports[0]!;
  if (first.error !== undefined && first.error !== 'max_turns') {
    throw new Error(`The first session failed before finishing (${first.error}); fix the provider and try again.`);
  }
  await runPool(tasks.slice(1), Number(values.concurrency), (task, i) => runOne(task, i + 1), (error) => {
    console.error(`  session error: ${error instanceof Error ? error.message : String(error)}`);
  });

  const byVariant = new Map<string, { n: number; pass: number; tokens: number }>();
  for (const report of reports) {
    const entry = byVariant.get(report.variant) ?? { n: 0, pass: 0, tokens: 0 };
    entry.n += 1;
    entry.pass += report.verdict.pass ? 1 : 0;
    entry.tokens += report.usage.input + report.usage.output;
    byVariant.set(report.variant, entry);
  }
  console.log('\nThis batch (see Mission Control and Flagsmith for the experiment):');
  for (const [variant, entry] of byVariant) {
    console.log(`  ${variant.padEnd(8)} ${entry.pass}/${entry.n} passed  ~${Math.round(entry.tokens / entry.n)} tokens/session`);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
