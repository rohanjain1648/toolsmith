import { describe, expect, it } from 'vitest';
import {
  compareToControl,
  inferTreatment,
  srmPValue,
  statsFromValues,
  type VariantStats,
} from './index';

// Reference values computed independently in Python from the documented
// delta-method formulas (statistics.NormalDist): packages/stats/reference/stats_reference.py
const occurrenceControl: VariantStats = { n: 100, sum: 60, sumSquares: 60 };
const occurrenceTreatment: VariantStats = { n: 100, sum: 75, sumSquares: 75 };

describe('statsFromValues', () => {
  it('accumulates n, sum and sum of squares', () => {
    expect(statsFromValues([0, 1, 1])).toEqual({ n: 3, sum: 2, sumSquares: 2 });
    expect(statsFromValues([2, 3])).toEqual({ n: 2, sum: 5, sumSquares: 13 });
    expect(statsFromValues([])).toEqual({ n: 0, sum: 0, sumSquares: 0 });
  });
});

describe('compareToControl', () => {
  it('matches flagsmith for 60/100 vs 75/100 occurrence', () => {
    const result = compareToControl(occurrenceControl, occurrenceTreatment);
    expect(result).not.toBeNull();
    expect(result!.lift).toBeCloseTo(0.25, 12);
    expect(result!.ciLow).toBeCloseTo(0.0037702598738905413, 9);
    expect(result!.ciHigh).toBeCloseTo(0.49622974012610954, 9);
    expect(result!.chanceToWin).toBeCloseTo(0.9767031483144339, 9);
  });

  it('matches flagsmith for a count metric where treatment is lower', () => {
    const result = compareToControl(
      { n: 100, sum: 230, sumSquares: 700 },
      { n: 100, sum: 150, sumSquares: 380 },
    );
    expect(result!.lift).toBeCloseTo(-0.3478260869565217, 12);
    expect(result!.ciLow).toBeCloseTo(-0.4770712434859074, 9);
    expect(result!.ciHigh).toBeCloseTo(-0.21858093042713594, 9);
    // tiny tail probability: compare relatively
    expect(result!.chanceToWin / 6.649463685226564e-8).toBeCloseTo(1, 4);
  });

  it('returns null when an arm has n<2 or control mean <= 0', () => {
    expect(compareToControl({ n: 1, sum: 1, sumSquares: 1 }, occurrenceTreatment)).toBeNull();
    expect(compareToControl(occurrenceControl, { n: 1, sum: 0, sumSquares: 0 })).toBeNull();
    expect(compareToControl({ n: 50, sum: 0, sumSquares: 0 }, occurrenceTreatment)).toBeNull();
  });

  it('zero standard error gives exact result', () => {
    const allOnes: VariantStats = { n: 60, sum: 60, sumSquares: 60 };
    const allTwos: VariantStats = { n: 60, sum: 120, sumSquares: 240 };
    expect(compareToControl(allOnes, allOnes)).toEqual({ lift: 0, ciLow: 0, ciHigh: 0, chanceToWin: 0.5 });
    expect(compareToControl(allOnes, allTwos)).toEqual({ lift: 1, ciLow: 1, ciHigh: 1, chanceToWin: 1 });
  });
});

describe('inferTreatment', () => {
  const occurrence = { aggregation: 'occurrence' as const, lowerIsBetter: false };

  it('withholds below 50 identities', () => {
    const control49: VariantStats = { n: 49, sum: 30, sumSquares: 30 };
    expect(inferTreatment(occurrence, control49, occurrenceTreatment)).toBeNull();
    expect(inferTreatment(occurrence, occurrenceControl, { n: 49, sum: 40, sumSquares: 40 })).toBeNull();
    expect(inferTreatment(occurrence, undefined, occurrenceTreatment)).toBeNull();
  });

  it('withholds occurrence below 5 conversions', () => {
    const fewConversions: VariantStats = { n: 100, sum: 4, sumSquares: 4 };
    expect(inferTreatment(occurrence, occurrenceControl, fewConversions)).toBeNull();
    // count metrics have no conversion floor
    const count = { aggregation: 'count' as const, lowerIsBetter: false };
    expect(inferTreatment(count, occurrenceControl, fewConversions)).not.toBeNull();
  });

  it('flips chanceToWin for lowerIsBetter', () => {
    const lower = { aggregation: 'occurrence' as const, lowerIsBetter: true };
    const result = inferTreatment(lower, occurrenceControl, occurrenceTreatment);
    expect(result!.lift).toBeCloseTo(0.25, 12);
    expect(result!.chanceToWin).toBeCloseTo(1 - 0.9767031483144339, 9);
  });
});

describe('srmPValue', () => {
  it('is 1 for a perfect split', () => {
    expect(srmPValue([50, 50], [0.5, 0.5])).toBe(1);
  });

  it('matches the chi-squared survival for two arms', () => {
    expect(srmPValue([600, 400], [0.5, 0.5])! / 2.53962858947086e-10).toBeCloseTo(1, 6);
    expect(srmPValue([520, 480], [0.5, 0.5])).toBeCloseTo(0.2059032107320683, 9);
  });

  it('matches the chi-squared survival for three arms', () => {
    expect(srmPValue([360, 320, 320], [1 / 3, 1 / 3, 1 / 3])).toBeCloseTo(0.20189651799465538, 9);
  });

  it('is null for one arm, zero traffic or a non-positive share', () => {
    expect(srmPValue([100], [1])).toBeNull();
    expect(srmPValue([0, 0], [0.5, 0.5])).toBeNull();
    expect(srmPValue([10, 10], [1, 0])).toBeNull();
  });
});
