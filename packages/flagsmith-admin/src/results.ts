import type { ExpectedDirection, ExperimentMetricLink, ExperimentResults, MetricAggregation, MetricDirection } from './types';

export const CONTROL_VARIANT = 'control';
/** Flagsmith's thresholds: winning above 95%, losing below 5%, SRM below 0.001. */
export const WIN_THRESHOLD = 0.95;
export const LOSE_THRESHOLD = 0.05;
export const SRM_THRESHOLD = 0.001;

export interface VariantView {
  key: string;
  n: number;
  /** the metric per identity: a rate for occurrence, otherwise a mean */
  value: number | null;
  lift: number | null;
  ciLow: number | null;
  ciHigh: number | null;
  chanceToWin: number | null;
  /** Flagsmith withheld inference (fewer than 50 identities or 5 conversions) */
  collecting: boolean;
}

export interface MetricView {
  metricId: number;
  name: string;
  aggregation: MetricAggregation;
  direction: MetricDirection;
  expected: ExpectedDirection;
  primary: boolean;
  variants: VariantView[];
}

export interface ResultsView {
  asOf: string | null;
  isFinal: boolean;
  srmPValue: number | null;
  srmWarning: boolean;
  metrics: MetricView[];
  /** set when the primary metric has a variant at ≥ 95% and no guardrail is confidently worse */
  recommendation: { variant: string; chanceToWin: number } | null;
}

function variantOrder(a: string, b: string): number {
  if (a === CONTROL_VARIANT) return -1;
  if (b === CONTROL_VARIANT) return 1;
  return a.localeCompare(b);
}

/** Turn Flagsmith's raw results payload into what a person needs to decide. */
export function interpretResults(
  results: ExperimentResults | null,
  links: readonly ExperimentMetricLink[],
  primaryMetricId: number,
): ResultsView {
  const payload = results?.payload ?? null;
  if (payload === null) {
    return { asOf: results?.as_of ?? null, isFinal: results?.is_final ?? false, srmPValue: null, srmWarning: false, metrics: [], recommendation: null };
  }

  const metrics: MetricView[] = payload.metrics.flatMap((result) => {
    const link = links.find((candidate) => candidate.metric === result.metric_id);
    if (link === undefined) return [];
    const variants = Object.keys(result.variants)
      .sort(variantOrder)
      .map((key): VariantView => {
        const stats = result.variants[key]!;
        const inference = key === CONTROL_VARIANT ? undefined : result.inference[key];
        return {
          key,
          n: stats.n,
          value: stats.n > 0 ? stats.sum / stats.n : null,
          lift: inference?.lift ?? null,
          ciLow: inference?.ci_low ?? null,
          ciHigh: inference?.ci_high ?? null,
          chanceToWin: inference?.chance_to_win ?? null,
          collecting: key !== CONTROL_VARIANT && (inference === null || inference === undefined),
        };
      });
    return [
      {
        metricId: result.metric_id,
        name: link.metric_name,
        aggregation: link.aggregation,
        direction: link.direction,
        expected: link.expected_direction,
        primary: result.metric_id === primaryMetricId,
        variants,
      },
    ];
  });
  metrics.sort((a, b) => Number(b.primary) - Number(a.primary));

  const srmPValue = payload.srm_p_value;
  const srmWarning = srmPValue !== null && srmPValue < SRM_THRESHOLD;
  return {
    asOf: results?.as_of ?? null,
    isFinal: results?.is_final ?? false,
    srmPValue,
    srmWarning,
    metrics,
    recommendation: srmWarning ? null : recommend(metrics),
  };
}

function recommend(metrics: readonly MetricView[]): ResultsView['recommendation'] {
  const primary = metrics.find((metric) => metric.primary);
  if (primary === undefined) return null;
  const candidates = primary.variants
    .filter((variant) => variant.key !== CONTROL_VARIANT && (variant.chanceToWin ?? 0) >= WIN_THRESHOLD)
    .sort((a, b) => (b.chanceToWin ?? 0) - (a.chanceToWin ?? 0));

  for (const candidate of candidates) {
    const harmsGuardrail = metrics.some(
      (metric) =>
        !metric.primary &&
        metric.direction !== 'informational' &&
        metric.variants.some((variant) => variant.key === candidate.key && variant.chanceToWin !== null && variant.chanceToWin <= LOSE_THRESHOLD),
    );
    if (!harmsGuardrail) return { variant: candidate.key, chanceToWin: candidate.chanceToWin! };
  }
  return null;
}
