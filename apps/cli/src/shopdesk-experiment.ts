import type { ExperimentSetupSpec } from '@toolsmith/flagsmith-admin';
import { loadCopyText } from '@toolsmith/shopdesk/domain';

export const DEFAULT_FLAG = 'shopdesk_tool_copy';

/** The four experiment metrics. The first is primary; the last two are cost guardrails. */
export const SHOPDESK_METRICS: ExperimentSetupSpec['metrics'] = [
  {
    name: 'Task success',
    event: 'task_success',
    aggregation: 'occurrence',
    direction: 'up',
    expected: 'increase',
    description: 'The agent completed the support task correctly, verified against the store.',
  },
  {
    name: 'Tool errors',
    event: 'tool_error',
    aggregation: 'count',
    direction: 'down',
    expected: 'decrease',
    description: 'Failed tool calls per session: invalid arguments, rejected requests, unknown tools.',
  },
  {
    name: 'Tool calls',
    event: 'tool_call',
    aggregation: 'count',
    direction: 'down',
    expected: 'not_increase',
    description: 'All tool calls per session. Guardrail: better copy should not make agents work harder.',
  },
  {
    name: 'Agent tokens',
    event: 'agent_tokens',
    aggregation: 'sum',
    direction: 'down',
    expected: 'not_increase',
    description: 'LLM tokens per session. Guardrail: longer copy is sent on every request and costs money.',
  },
];

export function shopdeskExperimentSpec(options: {
  projectId: number;
  environmentKey: string;
  flag: string;
  rolloutPercentage: number;
  selfHosted: boolean;
}): ExperimentSetupSpec {
  return {
    ...options,
    copies: { control: loadCopyText('control'), variants: [{ key: 'guided', value: loadCopyText('guided') }] },
    experimentName: 'Guided tool copy for ShopDesk agents',
    hypothesis:
      'Rewriting ShopDesk tool descriptions with purpose, prerequisites, units, formats and examples (guided) raises the share of support tasks AI agents complete correctly, without increasing tool calls or tokens.',
    metrics: SHOPDESK_METRICS,
  };
}
