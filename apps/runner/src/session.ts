import { randomUUID } from 'node:crypto';
import type { CompletionResponse, Verdict } from '@toolsmith/shopdesk/types';
import { TIMEZONE, TODAY } from '@toolsmith/shopdesk/domain';
import type { TaskInstance } from '@toolsmith/shopdesk/tasks';
import { connectShopdesk } from './mcp';
import type { Provider, Usage } from './providers/types';

/** One instruction for every agent, in every variant: only the tool copy differs. */
export const SYSTEM_PROMPT = [
  'You are a customer-support operations agent for ShopDesk, an online store in India. Prices are in Indian rupees (INR).',
  `Today's date is ${TODAY} (${TIMEZONE}).`,
  'Resolve the request using the ShopDesk tools. Do the work with the tools rather than describing it.',
  'If a request cannot be completed correctly with the tools, escalate it to a human with escalate_to_human instead of forcing another tool.',
  'When you are finished, reply with a one-paragraph summary of what you did.',
].join('\n');

export interface SessionReport {
  runId: string;
  model: string;
  provider: string;
  taskId: string;
  seed: number;
  variant: string;
  verdict: Verdict;
  turns: number;
  usage: Usage;
  durationMs: number;
  error?: string;
}

/** Run one agent on one task against ShopDesk, then ask ShopDesk to verify it. */
export async function runSession(options: {
  serverUrl: string;
  provider: Provider;
  task: TaskInstance;
  maxTurns?: number;
  runId?: string;
}): Promise<SessionReport> {
  const { serverUrl, provider, task } = options;
  const maxTurns = options.maxTurns ?? 12;
  const runId = options.runId ?? `run-${randomUUID()}`;
  const started = Date.now();
  let turns = 0;
  let usage: Usage = { input: 0, output: 0 };
  let error: string | undefined;

  if (provider.kind === 'external') {
    try {
      const result = await provider.run({ serverUrl, runId, prompt: task.prompt, system: SYSTEM_PROMPT });
      turns = result.turns;
      usage = result.usage;
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    }
  } else {
    const connection = await connectShopdesk(serverUrl, runId, `${provider.id}:${provider.model}`);
    try {
      let turn = await provider.start(SYSTEM_PROMPT, connection.tools, task.prompt);
      turns = 1;
      while (!turn.done && turns < maxTurns) {
        const results = await Promise.all(turn.toolCalls.map((call) => connection.call(call.id, call.name, call.args)));
        turn = await provider.continue(results);
        turns += 1;
      }
      if (!turn.done) error = 'max_turns';
    } catch (caught) {
      error = caught instanceof Error ? caught.message : String(caught);
    } finally {
      usage = provider.usage();
      await connection.close().catch(() => {});
    }
  }

  const response = await fetch(`${serverUrl.replace(/\/+$/, '')}/api/runs/${runId}/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      taskId: task.templateId,
      seed: task.seed,
      model: provider.model,
      provider: provider.id,
      tokens: usage,
      turns,
      ...(error === undefined ? {} : { error: error.slice(0, 2000) }),
    }),
  });
  if (!response.ok) throw new Error(`ShopDesk could not verify run ${runId}: ${response.status} ${await response.text()}`);
  const completion = (await response.json()) as CompletionResponse;

  return {
    runId,
    model: provider.model,
    provider: provider.id,
    taskId: task.templateId,
    seed: task.seed,
    variant: completion.variant,
    verdict: completion.verdict,
    turns,
    usage,
    durationMs: Date.now() - started,
    ...(error === undefined ? {} : { error }),
  };
}
