import { FALLBACK_VARIANT } from '@toolsmith/mcp';
import { inferTreatment, statsFromValues, type Aggregation, type Inference } from '@toolsmith/stats';
import type { FailureMode, MetricKey, SessionView, VariantSummary } from './types';

export const CONTROL_VARIANT = 'control';

interface LiveMetric {
  key: MetricKey;
  aggregation: Aggregation;
  lowerIsBetter: boolean;
  value: (session: SessionView) => number;
}

/** The same four metrics, aggregations and directions as the Flagsmith experiment. */
const METRICS: readonly LiveMetric[] = [
  { key: 'task_success', aggregation: 'occurrence', lowerIsBetter: false, value: (s) => (s.verdict?.pass ? 1 : 0) },
  {
    key: 'tool_error',
    aggregation: 'count',
    lowerIsBetter: true,
    value: (s) => s.calls.filter((call) => call.outcome !== 'ok').length,
  },
  { key: 'tool_call', aggregation: 'count', lowerIsBetter: true, value: (s) => s.calls.length },
  { key: 'agent_tokens', aggregation: 'sum', lowerIsBetter: true, value: (s) => s.tokens ?? 0 },
];

function variantOrder(a: string, b: string): number {
  const rank = (variant: string) => (variant === CONTROL_VARIANT ? 0 : variant === FALLBACK_VARIANT ? 2 : 1);
  return rank(a) - rank(b) || a.localeCompare(b);
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const perSession = (total: number, sessions: number) => (sessions === 0 ? null : total / sessions);

/** Per-variant totals plus live inference of each treatment against control. */
export function summariseVariants(sessions: readonly SessionView[]): VariantSummary[] {
  const groups = new Map<string, SessionView[]>();
  for (const session of sessions) {
    const group = groups.get(session.variant) ?? [];
    group.push(session);
    groups.set(session.variant, group);
  }
  const control = groups.get(CONTROL_VARIANT);

  return [...groups.keys()].sort(variantOrder).map((variant) => {
    const group = groups.get(variant)!;
    const successes = group.filter((session) => session.verdict?.pass).length;
    const toolCalls = sum(group.map((session) => session.calls.length));
    const toolErrors = sum(group.map((session) => session.calls.filter((call) => call.outcome !== 'ok').length));
    const tokens = sum(group.map((session) => session.tokens ?? 0));
    const comparable = variant !== CONTROL_VARIANT && variant !== FALLBACK_VARIANT && control !== undefined;

    const live = Object.fromEntries(
      METRICS.map((metric) => [
        metric.key,
        comparable
          ? inferTreatment(metric, statsFromValues(control.map(metric.value)), statsFromValues(group.map(metric.value)))
          : null,
      ]),
    ) as Record<MetricKey, Inference | null>;

    return {
      variant,
      sessions: group.length,
      completed: group.filter((session) => session.verdict !== undefined).length,
      successes,
      toolCalls,
      toolErrors,
      tokens,
      successRate: perSession(successes, group.length),
      errorsPerSession: perSession(toolErrors, group.length),
      callsPerSession: perSession(toolCalls, group.length),
      tokensPerSession: perSession(tokens, group.length),
      live,
    };
  });
}

/** Mask the parts of an error message that differ between otherwise identical errors. */
export function maskMessage(message: string): string {
  return message
    .replace(/\b(ORD|CUS|LI|RF|SC|ESC)-\d+\b/g, '$1-…')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/\d+(?:\.\d+)?/g, '#');
}

/** The most common failed calls, grouped by variant, tool, outcome and masked message. */
export function collectFailureModes(sessions: readonly SessionView[], limit = 30): FailureMode[] {
  const modes = new Map<string, FailureMode>();
  for (const session of sessions) {
    for (const call of session.calls) {
      if (call.outcome === 'ok') continue;
      const message = maskMessage(call.message ?? call.outcome);
      const key = JSON.stringify([session.variant, call.tool, call.outcome, message]);
      const mode = modes.get(key) ?? { variant: session.variant, tool: call.tool, outcome: call.outcome, message, count: 0 };
      mode.count += 1;
      modes.set(key, mode);
    }
  }
  return [...modes.values()]
    .sort(
      (a, b) =>
        b.count - a.count ||
        variantOrder(a.variant, b.variant) ||
        a.tool.localeCompare(b.tool) ||
        a.outcome.localeCompare(b.outcome) ||
        a.message.localeCompare(b.message),
    )
    .slice(0, limit);
}
