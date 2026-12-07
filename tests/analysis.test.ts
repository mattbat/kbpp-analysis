import { describe, expect, it } from 'vitest';
import {
  analyze,
  breakEvens,
  histogram,
  meanBreakdown,
  percentile,
  sensitivity,
} from '../src/analysis.ts';
import { cloneInput, DEFAULT_INPUT, DEFAULT_SETTINGS } from '../src/defaults.ts';
import { DEFAULT_PRICING } from '../src/pricing.ts';
import { simulate } from '../src/simulate.ts';

describe('analysis', () => {
  it('computes linear-interpolation percentiles accurately', () => {
    const arr = [10, 20, 30, 40, 50];
    expect(percentile(arr, 0)).toBe(10);
    expect(percentile(arr, 0.5)).toBe(30);
    expect(percentile(arr, 1)).toBe(50);
    expect(percentile(arr, 0.25)).toBe(20);
    expect(percentile(arr, 0.1)).toBeCloseTo(14, 10);
    expect(percentile(arr, 0.9)).toBeCloseTo(46, 10);
  });

  it('win shares sum to 1, regret >= 0, and meanBreakdown matches combo mean', () => {
    const s = { ...DEFAULT_SETTINGS, iterations: 1000 };
    const sim = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    const a = analyze(sim);

    const winSum = a.stats.reduce((acc, st) => acc + st.winShare, 0);
    expect(winSum).toBeCloseTo(1, 10);

    for (const st of a.stats) {
      expect(st.meanRegret).toBeGreaterThanOrEqual(0);
    }

    const recStats = a.stats[0]!;
    const recCombo = sim.combos[recStats.index]!;
    const bd = meanBreakdown(recCombo, DEFAULT_INPUT, s, DEFAULT_PRICING);
    expect(bd.total).toBeCloseTo(recStats.mean, 2);
    expect(
      bd.fixedAdults +
        bd.fixedKids +
        bd.gopb +
        bd.perPersonUsage[0] +
        bd.perPersonUsage[1] +
        bd.perPersonUsage[2] +
        bd.perPersonUsage[3] +
        bd.court,
    ).toBeCloseTo(bd.total, 6);
  });

  it('regret is 0 for a combo that wins 100% of iterations', () => {
    const zeroInput = cloneInput(DEFAULT_INPUT);
    for (const p of zeroInput) {
      p.openPlay = { min: 0, mode: 0, max: 0 };
      p.events = { min: 0, mode: 0, max: 0 };
      p.courtHours = { min: 0, mode: 0, max: 0 };
    }
    const sim = simulate(zeroInput, { ...DEFAULT_SETTINGS, iterations: 200 }, DEFAULT_PRICING);
    const a = analyze(sim);
    expect(a.stats[0]!.winShare).toBe(1);
    expect(a.stats[0]!.meanRegret).toBe(0);
    expect(sim.combos[a.recommendedIndex]!.id).toBe('ind-daily-daily|k1-daily|k2-daily|gopb-80');
  });

  it('histogram counts sum to N', () => {
    const vals = [100, 120, 150, 200, 200, 250, 300, 400, 500];
    const counts = histogram(vals, 10, 100, 500);
    expect(counts).toHaveLength(10);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(vals.length);
  });

  it('computes break-even Eagle -> Golden indoor open play = 60', () => {
    const rows = breakEvens(DEFAULT_PRICING);
    const indEagleGolden = rows.find(
      (r) => r.from === 'Individual Eagle' && r.to === 'Individual Golden Eagle',
    )!;
    expect(indEagleGolden.feeGap).toBe(300);
    const indoorOp = indEagleGolden.items.find((i) => i.activity.includes('Indoor open play'))!;
    expect(indoorOp.unitsToBreakEven).toBeCloseTo(60, 10);
  });

  it('sensitivity returns sorted swings and skips constant inputs', () => {
    const s = { ...DEFAULT_SETTINGS, iterations: 300 };
    const sim = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    const a = analyze(sim);
    const recId = sim.combos[a.recommendedIndex]!.id;
    const rows = sensitivity(DEFAULT_INPUT, s, DEFAULT_PRICING, recId, 200);
    // Kid 1 & Kid 2 courtHours are 0/0/0, so 16 - 2 = 14 uncertain inputs
    expect(rows).toHaveLength(14);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.swing).toBeGreaterThanOrEqual(rows[i]!.swing);
    }
  });
});
