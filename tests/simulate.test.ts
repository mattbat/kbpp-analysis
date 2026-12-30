import { describe, expect, it } from 'vitest';
import { cloneInput, cloneSettings, DEFAULT_INPUT, DEFAULT_SETTINGS } from '../src/defaults.ts';
import { clonePricing, DEFAULT_PRICING, priceYear } from '../src/pricing.ts';
import { cholesky, correlationMatrix, mulberry32 } from '../src/random.ts';
import { buildSamplers, sampleYear, simulate } from '../src/simulate.ts';

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length;
  let mx = 0;
  let my = 0;
  for (let i = 0; i < n; i++) {
    mx += xs[i]!;
    my += ys[i]!;
  }
  mx /= n;
  my /= n;
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = xs[i]! - mx;
    const b = ys[i]! - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  return num / Math.sqrt(dx * dy);
}

describe('simulate', () => {
  it('is deterministic for a fixed seed', () => {
    const s = { ...DEFAULT_SETTINGS, iterations: 200 };
    const r1 = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    const r2 = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    expect(Array.from(r1.bestIndex)).toEqual(Array.from(r2.bestIndex));
    expect(Array.from(r1.bestCost)).toEqual(Array.from(r2.bestCost));
  });

  it('produces empirical Pearson correlation ≈ 0.8 ± 0.05 between A1 and A2 openPlay', () => {
    const input = cloneInput(DEFAULT_INPUT);
    input[0].openPlay = { min: 0, mode: 100, max: 200 };
    input[1].openPlay = { min: 0, mode: 100, max: 200 };
    const s = { ...DEFAULT_SETTINGS, rhoAdults: 0.8 };
    const L = cholesky(correlationMatrix(s))!;
    const samplers = buildSamplers(input);
    const rng = mulberry32(4242);

    const a1: number[] = [];
    const a2: number[] = [];
    for (let i = 0; i < 8000; i++) {
      const yr = sampleYear(samplers, L, rng, true);
      a1.push(yr[0].openPlay);
      a2.push(yr[1].openPlay);
    }

    const r = pearson(a1, a2);
    expect(r).toBeGreaterThan(0.75);
    expect(r).toBeLessThan(0.85);
  });

  it('caps kid counts at max(adult) when kidsOnlyWithParent is enabled', () => {
    const input = cloneInput(DEFAULT_INPUT);
    input[0].openPlay = { min: 0, mode: 10, max: 20 };
    input[1].openPlay = { min: 0, mode: 10, max: 20 };
    input[2].openPlay = { min: 0, mode: 50, max: 100 };
    input[3].openPlay = { min: 0, mode: 50, max: 100 };
    input[2].events = { min: 0, mode: 40, max: 80 };
    input[2].courtHours = { min: 0, mode: 30, max: 60 };

    const s = cloneSettings(DEFAULT_SETTINGS);
    const L = cholesky(correlationMatrix(s))!;
    const samplers = buildSamplers(input);
    const rng = mulberry32(777);

    for (let i = 0; i < 1000; i++) {
      const yr = sampleYear(samplers, L, rng, true);
      expect(yr[2].openPlay).toBeLessThanOrEqual(Math.max(yr[0].openPlay, yr[1].openPlay));
      expect(yr[3].openPlay).toBeLessThanOrEqual(Math.max(yr[0].openPlay, yr[1].openPlay));
      expect(yr[2].events).toBeLessThanOrEqual(Math.max(yr[0].events, yr[1].events));
      expect(yr[3].events).toBeLessThanOrEqual(Math.max(yr[0].events, yr[1].events));
      expect(yr[2].courtHours).toBeLessThanOrEqual(Math.max(yr[0].courtHours, yr[1].courtHours));
      expect(yr[3].courtHours).toBeLessThanOrEqual(Math.max(yr[0].courtHours, yr[1].courtHours));
    }
  });

  it('matches priceYear and brute-force minimum across sampled years (gopb keep & earlyBird modes)', () => {
    for (const keep of [true, false]) {
      for (const eb of [false, true]) {
        const cfg = clonePricing(DEFAULT_PRICING);
        cfg.gopb.keep = keep;
        cfg.earlyBird.enabled = eb;
        const s = { ...DEFAULT_SETTINGS, iterations: 30 };
        const r = simulate(DEFAULT_INPUT, s, cfg);
        const C = r.combos.length;

        for (let i = 0; i < r.sampleYears.length; i++) {
          const yr = r.sampleYears[i]!;
          let bruteBestCost = Infinity;
          let bruteBestFixed = Infinity;
          let bruteBestIdx = 0;

          for (let c = 0; c < C; c++) {
            const combo = r.combos[c]!;
            const expected = priceYear(combo, yr, cfg).total;
            expect(r.costs[i * C + c]).toBeCloseTo(expected, 1);

            if (
              expected < bruteBestCost ||
              (expected === bruteBestCost && combo.fixedCost < bruteBestFixed)
            ) {
              bruteBestCost = expected;
              bruteBestFixed = combo.fixedCost;
              bruteBestIdx = c;
            }
          }

          expect(r.bestIndex[i]).toBe(bruteBestIdx);
          expect(r.bestCost[i]).toBeCloseTo(bruteBestCost, 5);
        }
      }
    }
  });

  it('runs 10,000 iterations in under 3 seconds in Node', () => {
    const t0 = performance.now();
    const r = simulate(DEFAULT_INPUT, { ...DEFAULT_SETTINGS, iterations: 10000 }, DEFAULT_PRICING);
    const elapsed = performance.now() - t0;
    expect(r.iterations).toBe(10000);
    expect(r.sampleYears).toHaveLength(25);
    expect(elapsed).toBeLessThan(3000);
  });
});
