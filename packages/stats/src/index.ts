/**
 * Bayesian experiment statistics, ported from Flagsmith Experimentation's
 * engine (api/experimentation/stats.py) so that live estimates computed by
 * Toolsmith agree with the official results Flagsmith reports.
 *
 * A variant is summarised by three running totals over its identities' values
 * (n, sum, sum of squares). For an occurrence metric each identity contributes
 * 0 or 1, so `sum` is the conversion count.
 */

export interface VariantStats {
  /** identities in the variant */
  n: number;
  /** total of their per-identity values */
  sum: number;
  /** total of the squared per-identity values */
  sumSquares: number;
}

export interface Inference {
  /** relative change vs control, e.g. 0.12 == +12% */
  lift: number;
  /** lower bound of the 95% credible interval for the lift */
  ciLow: number;
  /** upper bound of the 95% credible interval for the lift */
  ciHigh: number;
  /** probability (0–1) that the treatment moves the metric the good way */
  chanceToWin: number;
}

export type Aggregation = 'occurrence' | 'count' | 'sum' | 'mean';

export interface MetricShape {
  aggregation: Aggregation;
  lowerIsBetter: boolean;
}

/** A 95% interval spans the mean ± 1.96 standard deviations. */
export const Z_95 = 1.959963984540054;
/** Below these per-variant floors Flagsmith shows "collecting data". */
export const MIN_IDENTITIES_PER_VARIANT = 50;
export const MIN_CONVERSIONS_PER_VARIANT = 5;
/** Sample-ratio mismatch is only judged once there is enough traffic. */
export const SRM_MIN_TOTAL_IDENTITIES = 100;

export function statsFromValues(values: readonly number[]): VariantStats {
  let sum = 0;
  let sumSquares = 0;
  for (const value of values) {
    sum += value;
    sumSquares += value * value;
  }
  return { n: values.length, sum, sumSquares };
}

function mean(stats: VariantStats): number {
  return stats.sum / stats.n;
}

function variance(stats: VariantStats): number {
  // max(0, …) guards against tiny negative results from rounding.
  return Math.max(0, (stats.sumSquares - (stats.sum * stats.sum) / stats.n) / (stats.n - 1));
}

/**
 * Lift of treatment over control with a 95% interval and the probability the
 * treatment is up, using the delta-method normal approximation.
 */
export function compareToControl(control: VariantStats, treatment: VariantStats): Inference | null {
  if (control.n < 2 || treatment.n < 2) return null;
  const controlMean = mean(control);
  if (controlMean <= 0) return null;
  const treatmentMean = mean(treatment);

  const lift = (treatmentMean - controlMean) / controlMean;
  const errorVariance =
    variance(treatment) / (treatment.n * controlMean ** 2) +
    (treatmentMean ** 2 * variance(control)) / (control.n * controlMean ** 4);
  const standardError = Math.sqrt(errorVariance);

  if (standardError === 0) {
    const certainty = lift === 0 ? 0.5 : lift > 0 ? 1 : 0;
    return { lift, ciLow: lift, ciHigh: lift, chanceToWin: certainty };
  }
  return {
    lift,
    ciLow: lift - Z_95 * standardError,
    ciHigh: lift + Z_95 * standardError,
    chanceToWin: normalCdf(lift / standardError),
  };
}

/**
 * Flagsmith's product rules on top of {@link compareToControl}: withhold a
 * result below the sample floors, and for lower-is-better metrics report the
 * chance the treatment went *down*.
 */
export function inferTreatment(
  metric: MetricShape,
  control: VariantStats | undefined,
  treatment: VariantStats,
): Inference | null {
  if (
    control === undefined ||
    control.n < MIN_IDENTITIES_PER_VARIANT ||
    treatment.n < MIN_IDENTITIES_PER_VARIANT
  ) {
    return null;
  }
  if (
    metric.aggregation === 'occurrence' &&
    (control.sum < MIN_CONVERSIONS_PER_VARIANT || treatment.sum < MIN_CONVERSIONS_PER_VARIANT)
  ) {
    return null;
  }
  const inference = compareToControl(control, treatment);
  if (inference !== null && metric.lowerIsBetter) {
    return { ...inference, chanceToWin: 1 - inference.chanceToWin };
  }
  return inference;
}

/**
 * Sample-ratio mismatch: the probability that random assignment alone would
 * drift from the configured split at least as much as observed. Values below
 * 0.001 mean the split is broken. `null` when the question is meaningless.
 */
export function srmPValue(observed: readonly number[], expectedShares: readonly number[]): number | null {
  const total = observed.reduce((acc, count) => acc + count, 0);
  if (observed.length < 2 || total === 0 || expectedShares.some((share) => share <= 0)) {
    return null;
  }
  let statistic = 0;
  observed.forEach((count, i) => {
    const expected = total * (expectedShares[i] ?? 0);
    statistic += (count - expected) ** 2 / expected;
  });
  return chiSquaredSurvival(statistic, observed.length - 1);
}

function chiSquaredSurvival(statistic: number, degreesOfFreedom: number): number {
  if (statistic <= 0) return 1;
  // Exact for integer degrees of freedom: Q(1/2, y) = erfc(√y), Q(1, y) = e^-y,
  // and Q(a+1, y) = Q(a, y) + y^a e^-y / Γ(a+1).
  const y = statistic / 2;
  let a: number;
  let survival: number;
  let gammaOfAPlusOne: number;
  if (degreesOfFreedom % 2 === 1) {
    a = 0.5;
    survival = erfc(Math.sqrt(y));
    gammaOfAPlusOne = Math.sqrt(Math.PI) / 2; // Γ(1.5)
  } else {
    a = 1;
    survival = Math.exp(-y);
    gammaOfAPlusOne = 1; // Γ(2)
  }
  let term = Math.exp(a * Math.log(y) - y) / gammaOfAPlusOne;
  while (a + 1 <= degreesOfFreedom / 2) {
    survival += term;
    a += 1;
    term *= y / a;
  }
  return survival;
}

/** Standard normal cumulative distribution function. */
export function normalCdf(x: number): number {
  return 0.5 * erfc(-x / Math.SQRT2);
}

const TWO_OVER_SQRT_PI = 2 / Math.sqrt(Math.PI);
const ONE_OVER_SQRT_PI = 1 / Math.sqrt(Math.PI);

/** Complementary error function, accurate to ~1e-15 (relative in the tail). */
export function erfc(x: number): number {
  if (Number.isNaN(x)) return Number.NaN;
  if (x < 0) return 2 - erfc(-x);
  if (x < 3) return 1 - erfSeries(x);
  return erfcContinuedFraction(x);
}

/**
 * erf(x) = 2/√π · e^(−x²) · Σ (2x²)^n · x / (1·3·…·(2n+1)).
 * Every term is positive, so there is no cancellation.
 */
function erfSeries(x: number): number {
  const x2 = x * x;
  let term = x;
  let sum = x;
  for (let n = 1; n < 1000; n++) {
    term *= (2 * x2) / (2 * n + 1);
    sum += term;
    if (term < sum * 1e-17) break;
  }
  return TWO_OVER_SQRT_PI * Math.exp(-x2) * sum;
}

/**
 * Laplace's continued fraction, evaluated with the modified Lentz method:
 * √π · e^(x²) · erfc(x) = 1 / (x + (1/2)/(x + 1/(x + (3/2)/(x + 2/(x + …))))).
 */
function erfcContinuedFraction(x: number): number {
  const tiny = 1e-300;
  let f = x;
  let c = f;
  let d = 0;
  for (let k = 1; k < 1000; k++) {
    const a = k / 2;
    d = x + a * d;
    if (d === 0) d = tiny;
    d = 1 / d;
    c = x + a / c;
    if (c === 0) c = tiny;
    const delta = c * d;
    f *= delta;
    if (Math.abs(delta - 1) < 1e-16) break;
  }
  return (Math.exp(-x * x) * ONE_OVER_SQRT_PI) / f;
}
