import { describe, expect, it } from 'vitest';
import { collectFailureModes, summariseVariants } from './live-stats';
import type { SessionView } from './types';

function session(partial: Partial<SessionView> & Pick<SessionView, 'identity' | 'variant'>): SessionView {
  return { calls: [], startedAt: 0, ...partial };
}

const okCall = { tool: 'get_order', outcome: 'ok' as const, at: 1 };
const badAmount = (amount: number) => ({
  tool: 'refund_order',
  outcome: 'invalid_arguments' as const,
  message: `Invalid arguments: amount: expected int, received ${amount}`,
  at: 2,
});

describe('summariseVariants', () => {
  it('counts sessions, completions, successes, calls, errors and tokens per variant', () => {
    const summaries = summariseVariants([
      session({ identity: 'a', variant: 'control', calls: [okCall, badAmount(12.5), badAmount(249.5)], verdict: { pass: false, reasons: ['x'] }, tokens: 1000 }),
      session({ identity: 'b', variant: 'control', calls: [okCall], verdict: { pass: true, reasons: [] }, tokens: 600 }),
      session({ identity: 'c', variant: 'guided', calls: [okCall, okCall], verdict: { pass: true, reasons: [] }, tokens: 1500 }),
      session({ identity: 'd', variant: 'guided', calls: [] }),
      session({ identity: 'e', variant: 'fallback', calls: [okCall] }),
    ]);
    expect(summaries.map((summary) => summary.variant)).toEqual(['control', 'guided', 'fallback']);
    const [control, guided] = summaries as [typeof summaries[0], typeof summaries[0]];
    expect(control).toMatchObject({
      sessions: 2,
      completed: 2,
      successes: 1,
      toolCalls: 4,
      toolErrors: 2,
      tokens: 1600,
      successRate: 0.5,
      errorsPerSession: 1,
      callsPerSession: 2,
      tokensPerSession: 800,
    });
    expect(guided).toMatchObject({ sessions: 2, completed: 1, successes: 1, toolCalls: 2, toolErrors: 0, successRate: 0.5 });
    // below 50 identities per arm nothing is inferred
    expect(guided.live).toEqual({ task_success: null, tool_error: null, tool_call: null, agent_tokens: null });
  });

  it('infers each treatment against control with the right direction', () => {
    const many = (variant: string, count: number, successes: number, errors: number): SessionView[] =>
      Array.from({ length: count }, (_, i) =>
        session({
          identity: `${variant}-${i}`,
          variant,
          calls: i < errors ? [badAmount(1)] : [okCall],
          verdict: { pass: i < successes, reasons: [] },
          tokens: 1000,
        }),
      );
    const summaries = summariseVariants([...many('control', 60, 30, 30), ...many('guided', 60, 45, 10)]);
    const guided = summaries.find((summary) => summary.variant === 'guided')!;
    const control = summaries.find((summary) => summary.variant === 'control')!;
    expect(control.live.task_success).toBeNull();
    // success 0.75 vs 0.5 → lift +50%
    expect(guided.live.task_success!.lift).toBeCloseTo(0.5, 12);
    expect(guided.live.task_success!.chanceToWin).toBeGreaterThan(0.95);
    // errors fell from 0.5 to 1/6 per session: lower is better, so a high chance to win
    expect(guided.live.tool_error!.lift).toBeCloseTo(-2 / 3, 12);
    expect(guided.live.tool_error!.chanceToWin).toBeGreaterThan(0.95);
    // identical token use: lift 0 and no spread → exact 50/50
    expect(guided.live.agent_tokens).toEqual({ lift: 0, ciLow: 0, ciHigh: 0, chanceToWin: 0.5 });
  });
});

describe('collectFailureModes', () => {
  it('groups failures by variant, tool, outcome and message shape', () => {
    const modes = collectFailureModes([
      session({ identity: 'a', variant: 'control', calls: [badAmount(12.5), okCall] }),
      session({ identity: 'b', variant: 'control', calls: [badAmount(249.5)] }),
      session({
        identity: 'c',
        variant: 'control',
        calls: [{ tool: 'refund_order', outcome: 'rejected', message: 'Order ORD-10090 is cancelled and cannot be refunded.', at: 3 }],
      }),
      session({
        identity: 'd',
        variant: 'guided',
        calls: [{ tool: 'refund_order', outcome: 'rejected', message: 'Order ORD-10011 is cancelled and cannot be refunded.', at: 3 }],
      }),
    ]);
    expect(modes).toEqual([
      {
        variant: 'control',
        tool: 'refund_order',
        outcome: 'invalid_arguments',
        message: 'Invalid arguments: amount: expected int, received #',
        count: 2,
      },
      { variant: 'control', tool: 'refund_order', outcome: 'rejected', message: 'Order ORD-… is cancelled and cannot be refunded.', count: 1 },
      { variant: 'guided', tool: 'refund_order', outcome: 'rejected', message: 'Order ORD-… is cancelled and cannot be refunded.', count: 1 },
    ]);
  });
});
