export interface Range {
  min: number;
  mode: number;
  max: number;
}

export interface PertParams {
  alpha: number;
  beta: number;
  mean: number;
  sd: number;
}

export function pertParams(a: number, m: number, b: number): PertParams {
  if (b <= a) {
    return { alpha: 1, beta: 1, mean: a, sd: 0 };
  }
  const span = b - a;
  const alpha = 1 + (4 * (m - a)) / span;
  const beta = 1 + (4 * (b - m)) / span;
  const mean = (a + 4 * m + b) / 6;
  const sum = alpha + beta;
  const sd = Math.sqrt((alpha * beta) / (sum * sum * (sum + 1))) * span;
  return { alpha, beta, mean, sd };
}

const LANCZOS_COEFFS = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/** Natural log of the gamma function via Lanczos approximation. */
export function logGamma(z: number): number {
  if (z < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  }
  const x = z - 1;
  let a = LANCZOS_COEFFS[0]!;
  for (let i = 1; i < LANCZOS_COEFFS.length; i++) {
    a += LANCZOS_COEFFS[i]! / (x + i);
  }
  const t = x + 7.5;
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Continued fraction for incomplete beta (Numerical Recipes modified Lentz). */
function betacf(x: number, a: number, b: number): number {
  const MAXIT = 300;
  const EPS = 1e-12;
  const FPMIN = 1e-30;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) {
      break;
    }
  }
  return h;
}

/** Regularized incomplete beta function I_x(a, b). */
export function betaInc(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betacf(x, a, b)) / a;
  }
  return 1 - (bt * betacf(1 - x, b, a)) / b;
}

const TABLE_STEPS = 2000;

/**
 * Builds an inverse-CDF sampler for a PERT distribution using a 2001-point
 * lookup table with binary search and linear interpolation.
 */
export function makePertSampler(range: Range): (u: number) => number {
  const { min, mode, max } = range;
  if (max <= min) {
    return () => min;
  }
  const { alpha, beta } = pertParams(min, mode, max);
  const cdf = new Float64Array(TABLE_STEPS + 1);
  cdf[0] = 0;
  cdf[TABLE_STEPS] = 1;
  for (let i = 1; i < TABLE_STEPS; i++) {
    cdf[i] = betaInc(i / TABLE_STEPS, alpha, beta);
  }

  const span = max - min;
  return (u: number): number => {
    if (u <= 0) return min;
    if (u >= 1) return max;

    let lo = 0;
    let hi = TABLE_STEPS;
    while (hi - lo > 1) {
      const mid = (lo + hi) >>> 1;
      if (cdf[mid]! <= u) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    const cLo = cdf[lo]!;
    const cHi = cdf[hi]!;
    const frac = cHi > cLo ? (u - cLo) / (cHi - cLo) : 0;
    const x = (lo + frac) / TABLE_STEPS;
    return min + x * span;
  };
}
