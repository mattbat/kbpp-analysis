import { describe, expect, it } from 'vitest';
import { cholesky, correlationMatrix, mulberry32, normalPair, normCdf } from '../src/random.ts';

describe('random', () => {
  it('mulberry32 is deterministic and stays in [0, 1)', () => {
    const a = mulberry32(12345);
    const b = mulberry32(12345);
    for (let i = 0; i < 100; i++) {
      const va = a();
      const vb = b();
      expect(va).toBe(vb);
      expect(va).toBeGreaterThanOrEqual(0);
      expect(va).toBeLessThan(1);
    }
  });

  it('normalPair produces finite numbers', () => {
    const rng = mulberry32(42);
    for (let i = 0; i < 100; i++) {
      const [z0, z1] = normalPair(rng);
      expect(Number.isFinite(z0)).toBe(true);
      expect(Number.isFinite(z1)).toBe(true);
    }
  });

  it('cholesky decomposes a known 2x2 positive-definite matrix', () => {
    const L = cholesky([
      [4, 2],
      [2, 5],
    ]);
    expect(L).not.toBeNull();
    expect(L![0]![0]).toBeCloseTo(2, 10);
    expect(L![0]![1]).toBeCloseTo(0, 10);
    expect(L![1]![0]).toBeCloseTo(1, 10);
    expect(L![1]![1]).toBeCloseTo(2, 10);
  });

  it('cholesky handles positive semi-definite correlation matrix with rho = 1', () => {
    const m = correlationMatrix({ rhoAdults: 1, rhoKids: 1, rhoAdultKid: 1 });
    const L = cholesky(m);
    expect(L).not.toBeNull();
    // Verify L * L^T == m
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          sum += L![i]![k]! * L![j]![k]!;
        }
        expect(sum).toBeCloseTo(m[i]![j]!, 8);
      }
    }
  });

  it('cholesky returns null for a non-PSD correlation matrix', () => {
    const m = correlationMatrix({ rhoAdults: 0, rhoKids: 0, rhoAdultKid: 0.9 });
    expect(cholesky(m)).toBeNull();
  });

  it('normCdf matches standard normal benchmarks', () => {
    expect(normCdf(0)).toBeCloseTo(0.5, 6);
    expect(normCdf(1.96)).toBeCloseTo(0.9750021, 4);
    expect(normCdf(-1.96)).toBeCloseTo(0.0249979, 4);
  });
});
