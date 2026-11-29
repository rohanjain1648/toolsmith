import type { TaskInstance } from '@toolsmith/shopdesk/tasks';
import type { AgentTurn, LoopProvider, ToolCall, ToolResultMessage } from './types';

/**
 * A scripted agent that performs a task's correct actions directly from its
 * ground truth. Plumbing smoke runs only (exposures → events → results); its
 * outcomes say nothing about copy and must never be reported as an experiment.
 */
export function createOracleProvider(task: TaskInstance): LoopProvider {
  const calls: ToolCall[] = task.expected.mutations.map((mutation, index) => {
    const id = `oracle-${index}`;
    switch (mutation.kind) {
      case 'refund':
        return {
          id,
          name: 'refund_order',
          args: { order_id: mutation.orderId, amount: mutation.amount, reason: mutation.reason, ...(mutation.lineId ? { line_id: mutation.lineId } : {}) },
        };
      case 'address':
        return {
          id,
          name: 'update_shipping_address',
          args: {
            order_id: mutation.orderId,
            line1: mutation.address.line1,
            city: mutation.address.city,
            postal_code: mutation.address.postalCode,
            country_code: mutation.address.countryCode,
          },
        };
      case 'credit':
        return { id, name: 'issue_store_credit', args: { customer_id: mutation.customerId, amount: mutation.amount, expires_on: mutation.expiresOn } };
      case 'escalation':
        return { id, name: 'escalate_to_human', args: { summary: `Needs a human: ${task.title}.`, ...(mutation.orderId ? { order_id: mutation.orderId } : {}) } };
    }
  });
  return createScriptedProvider([calls]);
}

/**
 * A deterministic stand-in for a model, for automated tests and plumbing smoke
 * runs only. Its sessions carry agent_model "scripted:scripted" and are never
 * experiment data.
 */
export function createScriptedProvider(
  steps: ToolCall[][],
  options: { loop?: boolean; onResults?: (results: ToolResultMessage[]) => void } = {},
): LoopProvider {
  let index = 0;
  const next = (): AgentTurn => {
    const step = options.loop ? steps[index % steps.length] : steps[index];
    index += 1;
    return step === undefined ? { text: 'Done.', toolCalls: [], done: true } : { toolCalls: step, done: false };
  };
  return {
    kind: 'loop',
    id: 'scripted',
    model: 'scripted',
    start: async () => next(),
    continue: async (results) => {
      options.onResults?.(results);
      return next();
    },
    usage: () => ({ input: 0, output: 0 }),
  };
}
