import { describe, expect, it } from 'vitest';
import { interpretResults } from './results';
import type { ExperimentMetricLink, ExperimentResults } from './types';

const links: ExperimentMetricLink[] = [
  { id: 1, metric: 11, metric_name: 'Task success', aggregation: 'occurrence', direction: 'up', expected_direction: 'increase' },
  { id: 2, metric: 12, metric_name: 'Tool errors', aggregation: 'count', direction: 'down', expected_direction: 'decrease' },
  { id: 3, metric: 13, metric_name: 'Agent tokens', aggregation: 'sum', direction: 'down', expected_direction: 'not_increase' },
];

function results(overrides: { guidedSuccess?: number | null; guidedTokens?: number | null; srm?: number | null }): ExperimentResults {
  const inference = (chance: number | null) =>
    chance === null ? null : { lift: 0.2, ci_low: 0.05, ci_high: 0.35, chance_to_win: chance };
  return {
    as_of: '2026-11-27T10:00:00Z',
    last_error_at: null,
    refresh_requested_at: '2026-11-27T09:59:00Z',
    is_final: false,
    payload: {
      srm_p_value: overrides.srm ?? 0.4,
      exposures_timeseries: { granularity: 'hour', points: [] },
      metrics: [
        {
          metric_id: 11,
          variants: { control: { n: 150, sum: 90, sum_squares: 90 }, guided: { n: 148, sum: 120, sum_squares: 120 } },
          inference: { guided: inference(overrides.guidedSuccess === undefined ? 0.97 : overrides.guidedSuccess) },
          conversions_timeseries: null,
        },
        {
          metric_id: 12,
          variants: { control: { n: 150, sum: 300, sum_squares: 900 }, guided: { n: 148, sum: 74, sum_squares: 120 } },
          inference: { guided: inference(0.99) },
          conversions_timeseries: null,
        },
        {
          metric_id: 13,
          variants: { control: { n: 150, sum: 600_000, sum_squares: 2.6e9 }, guided: { n: 148, sum: 680_000, sum_squares: 3.3e9 } },
          inference: { guided: inference(overrides.guidedTokens === undefined ? 0.3 : overrides.guidedTokens) },
          conversions_timeseries: null,
        },
      ],
    },
  };
}

describe('interpretResults', () => {
  it('maps metric names, per-identity values and inference', () => {
    const view = interpretResults(results({}), links, 11);
    expect(view.asOf).toBe('2026-11-27T10:00:00Z');
    expect(view.metrics.map((metric) => [metric.name, metric.primary])).toEqual([
      ['Task success', true],
      ['Tool errors', false],
      ['Agent tokens', false],
    ]);
    const [control, guided] = view.metrics[0]!.variants;
    expect(control).toEqual({ key: 'control', n: 150, value: 0.6, lift: null, ciLow: null, ciHigh: null, chanceToWin: null, collecting: false });
    expect(guided).toMatchObject({ key: 'guided', n: 148, lift: 0.2, ciLow: 0.05, ciHigh: 0.35, chanceToWin: 0.97, collecting: false });
    expect(guided!.value).toBeCloseTo(120 / 148, 12);
    expect(view.metrics[1]!.variants[0]!.value).toBe(2);
  });

  it('marks variants without inference as collecting data', () => {
    const view = interpretResults(results({ guidedSuccess: null }), links, 11);
    expect(view.metrics[0]!.variants[1]).toMatchObject({ key: 'guided', collecting: true, chanceToWin: null });
    expect(view.recommendation).toBeNull();
  });

  it('recommends guided at 0.97 with healthy guardrails', () => {
    expect(interpretResults(results({}), links, 11).recommendation).toEqual({ variant: 'guided', chanceToWin: 0.97 });
  });

  it('withholds the recommendation when a guardrail is confidently worse', () => {
    expect(interpretResults(results({ guidedTokens: 0.03 }), links, 11).recommendation).toBeNull();
  });

  it('withholds the recommendation and warns on sample ratio mismatch', () => {
    const view = interpretResults(results({ srm: 0.0004 }), links, 11);
    expect(view.srmWarning).toBe(true);
    expect(view.recommendation).toBeNull();
  });

  it('handles results that are not computed yet', () => {
    expect(interpretResults(null, links, 11)).toEqual({
      asOf: null,
      isFinal: false,
      srmPValue: null,
      srmWarning: false,
      metrics: [],
      recommendation: null,
    });
  });
});
