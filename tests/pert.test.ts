import { describe, expect, it } from 'vitest';
import { betaInc, makePertSampler, pertParams } from '../src/pert.ts';
import { mulberry32 } from '../src/random.ts';

describe('pert', () => {
  it('computes PERT parameters for symmetric range (0, 5, 10)', () => {
    const p = pertParams(0, 5, 10);
    expect(p.alpha).toBeCloseTo(3, 10);
    expect(p.beta).toBeCloseTo(3, 10);
    expect(p.mean).toBeCloseTo(5, 10);
    expect(p.sd).toBeCloseTo(Math.sqrt(9 / (36 * 7)) * 10, 10);
  });

  it('computes regularized incomplete beta accurately', () => {
    expect(betaInc(0.5, 2, 2)).toBeCloseTo(0.5, 6);
    expect(betaInc(0.3, 2, 5)).toBeCloseTo(0.579825, 6);
    expect(betaInc(0, 2, 5)).toBe(0);
    expect(betaInc(1, 2, 5)).toBe(1);
  });

  it('sampler is monotone in u and returns exact endpoints at 0 and 1', () => {
    const sampler = makePertSampler({ min: 10, mode: 30, max: 90 });
    expect(sampler(0)).toBe(10);
    expect(sampler(1)).toBe(90);

    let prev = sampler(0);
    for (let i = 1; i <= 200; i++) {
      const cur = sampler(i / 200);
      expect(cur).toBeGreaterThanOrEqual(prev);
      prev = cur;
    }
  });

  it('sample mean of 20k draws matches PERT mean within 1%', () => {
    const range = { min: 10, mode: 40, max: 130 };
    const { mean } = pertParams(range.min, range.mode, range.max);
    const sampler = makePertSampler(range);
    const rng = mulberry32(98765);

    const N = 20000;
    let sum = 0;
    for (let i = 0; i < N; i++) {
      sum += sampler(rng());
    }
    const sampleMean = sum / N;
    expect(Math.abs(sampleMean - mean) / mean).toBeLessThan(0.01);
  });

  it('handles degenerate range a === b as a constant', () => {
    const p = pertParams(25, 25, 25);
    expect(p.mean).toBe(25);
    expect(p.sd).toBe(0);
    const sampler = makePertSampler({ min: 25, mode: 25, max: 25 });
    expect(sampler(0)).toBe(25);
    expect(sampler(0.5)).toBe(25);
    expect(sampler(1)).toBe(25);
  });
});
