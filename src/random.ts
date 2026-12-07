export interface CorrelationInput {
  rhoAdults: number;
  rhoKids: number;
  rhoAdultKid: number;
}

/** Deterministic PRNG returning uniform values in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller transform returning two independent standard normal draws. */
export function normalPair(rng: () => number): [number, number] {
  const u1 = 1 - rng(); // in (0, 1], avoids log(0)
  const u2 = rng();
  const r = Math.sqrt(-2 * Math.log(u1));
  const theta = 2 * Math.PI * u2;
  return [r * Math.cos(theta), r * Math.sin(theta)];
}

/**
 * Lower-triangular Cholesky decomposition supporting positive semi-definite
 * correlation matrices (e.g., rho = 1.0). Returns null if the matrix is not
 * positive semi-definite.
 */
export function cholesky(m: readonly (readonly number[])[]): number[][] | null {
  const n = m.length;
  const L: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));

  for (let i = 0; i < n; i++) {
    const rowM = m[i]!;
    const rowL = L[i]!;
    let sumDiag = 0;
    for (let k = 0; k < i; k++) {
      const v = rowL[k]!;
      sumDiag += v * v;
    }
    const diag = rowM[i]! - sumDiag;
    if (diag < -1e-9) {
      return null;
    }
    if (diag <= 1e-12) {
      rowL[i] = 0;
      for (let j = i + 1; j < n; j++) {
        let sumOff = 0;
        const rowMj = m[j]!;
        const rowLj = L[j]!;
        for (let k = 0; k < i; k++) {
          sumOff += rowLj[k]! * rowL[k]!;
        }
        const residual = rowMj[i]! - sumOff;
        if (Math.abs(residual) > 1e-7) {
          return null;
        }
        rowLj[i] = 0;
      }
    } else {
      const pivot = Math.sqrt(diag);
      rowL[i] = pivot;
      for (let j = i + 1; j < n; j++) {
        let sumOff = 0;
        const rowMj = m[j]!;
        const rowLj = L[j]!;
        for (let k = 0; k < i; k++) {
          sumOff += rowLj[k]! * rowL[k]!;
        }
        rowLj[i] = (rowMj[i]! - sumOff) / pivot;
      }
    }
  }

  return L;
}

/** Error function approximation (Abramowitz & Stegun 7.1.26, max error ~1.5e-7). */
function erf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const poly =
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t);
  return sign * (1 - poly * Math.exp(-ax * ax));
}

/** Standard normal CDF Φ(z). */
export function normCdf(z: number): number {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/** 4×4 household correlation matrix ordered [A1, A2, K1, K2]. */
export function correlationMatrix(s: CorrelationInput): number[][] {
  const ra = s.rhoAdults;
  const rk = s.rhoKids;
  const rak = s.rhoAdultKid;
  return [
    [1, ra, rak, rak],
    [ra, 1, rak, rak],
    [rak, rak, 1, rk],
    [rak, rak, rk, 1],
  ];
}
