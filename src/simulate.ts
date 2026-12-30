import { makePertSampler, type Range } from './pert.ts';
import {
  coupleFreeEvents,
  enumerateCombos,
  freeEventCredit,
  individualFreeEvents,
  KID_RATE_TIER,
  splitIndoor,
  TIER_RANK,
  TIERS,
  type Combo,
  type HouseholdYear,
  type PricingConfig,
} from './pricing.ts';
import { cholesky, correlationMatrix, mulberry32, normalPair, normCdf } from './random.ts';

export const PARAMS = ['openPlay', 'events', 'courtHours', 'indoorPct'] as const;
export type ParamKey = (typeof PARAMS)[number];

export interface PersonInput {
  name: string;
  openPlay: Range;
  events: Range;
  courtHours: Range;
  indoorPct: Range;
}

export type HouseholdInput = [PersonInput, PersonInput, PersonInput, PersonInput];

export interface SimSettings {
  iterations: number;
  seed: number;
  rhoAdults: number;
  rhoKids: number;
  rhoAdultKid: number;
  kidsOnlyWithParent: boolean;
}

export interface SimResult {
  combos: Combo[];
  iterations: number;
  costs: Float32Array;
  bestIndex: Int32Array;
  bestCost: Float64Array;
  sampleYears: HouseholdYear[];
}

export type SamplerMatrix = [
  [(u: number) => number, (u: number) => number, (u: number) => number, (u: number) => number],
  [(u: number) => number, (u: number) => number, (u: number) => number, (u: number) => number],
  [(u: number) => number, (u: number) => number, (u: number) => number, (u: number) => number],
  [(u: number) => number, (u: number) => number, (u: number) => number, (u: number) => number],
];

export function buildSamplers(input: HouseholdInput): SamplerMatrix {
  return [0, 1, 2, 3].map((i) => {
    const p = input[i]!;
    return [
      makePertSampler(p.openPlay),
      makePertSampler(p.events),
      makePertSampler(p.courtHours),
      makePertSampler(p.indoorPct),
    ];
  }) as SamplerMatrix;
}

/**
 * Samples one correlated household year using the Cholesky factor L and PERT samplers.
 * Param order: openPlay (0), events (1), courtHours (2), indoorPct (3).
 */
export function sampleYear(
  samplers: SamplerMatrix,
  L: readonly (readonly number[])[],
  rng: () => number,
  kidsOnlyWithParent: boolean,
): HouseholdYear {
  const L0 = L[0]!;
  const L1 = L[1]!;
  const L2 = L[2]!;
  const L3 = L[3]!;

  const vals: [number[], number[], number[], number[]] = [
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ];

  for (let p = 0; p < 4; p++) {
    const [e0, e1] = normalPair(rng);
    const [e2, e3] = normalPair(rng);

    const z0 = L0[0]! * e0;
    const z1 = L1[0]! * e0 + L1[1]! * e1;
    const z2 = L2[0]! * e0 + L2[1]! * e1 + L2[2]! * e2;
    const z3 = L3[0]! * e0 + L3[1]! * e1 + L3[2]! * e2 + L3[3]! * e3;

    let v0 = samplers[0][p]!(normCdf(z0));
    let v1 = samplers[1][p]!(normCdf(z1));
    let v2 = samplers[2][p]!(normCdf(z2));
    let v3 = samplers[3][p]!(normCdf(z3));

    if (p < 3) {
      v0 = Math.round(v0);
      v1 = Math.round(v1);
      v2 = Math.round(v2);
      v3 = Math.round(v3);
      if (kidsOnlyWithParent) {
        const adultMax = v0 >= v1 ? v0 : v1;
        if (v2 > adultMax) v2 = adultMax;
        if (v3 > adultMax) v3 = adultMax;
      }
    } else {
      v0 = Math.max(0, Math.min(100, v0));
      v1 = Math.max(0, Math.min(100, v1));
      v2 = Math.max(0, Math.min(100, v2));
      v3 = Math.max(0, Math.min(100, v3));
    }

    vals[0][p] = v0;
    vals[1][p] = v1;
    vals[2][p] = v2;
    vals[3][p] = v3;
  }

  return [
    { openPlay: vals[0][0]!, events: vals[0][1]!, courtHours: vals[0][2]!, indoorPct: vals[0][3]! },
    { openPlay: vals[1][0]!, events: vals[1][1]!, courtHours: vals[1][2]!, indoorPct: vals[1][3]! },
    { openPlay: vals[2][0]!, events: vals[2][1]!, courtHours: vals[2][2]!, indoorPct: vals[2][3]! },
    { openPlay: vals[3][0]!, events: vals[3][1]!, courtHours: vals[3][2]!, indoorPct: vals[3][3]! },
  ];
}

export function simulate(
  input: HouseholdInput,
  s: SimSettings,
  cfg: PricingConfig,
): SimResult {
  const L = cholesky(correlationMatrix(s));
  if (!L) {
    throw new Error('Correlation settings are inconsistent');
  }

  const combos = enumerateCombos(cfg);
  const C = combos.length;
  const N = s.iterations;
  const samplers = buildSamplers(input);
  const rng = mulberry32(s.seed);

  const costs = new Float32Array(N * C);
  const bestIndex = new Int32Array(N);
  const bestCost = new Float64Array(N);
  const sampleYears: HouseholdYear[] = [];

  // Precompute integer lookup indices per combo for fast, exact pricing equivalent to priceYear().
  // Index layout: tierRank * 2 + gopbBit (0..7)
  // coupleKind: 0 = individual, 1 = couple-eagle, 2 = couple-golden, 3 = couple-freedom
  const comboFixed = new Float64Array(C);
  const comboP0 = new Uint8Array(C);
  const comboP1 = new Uint8Array(C);
  const comboP2 = new Uint8Array(C);
  const comboP3 = new Uint8Array(C);
  const comboCoupleKind = new Uint8Array(C);

  for (let c = 0; c < C; c++) {
    const combo = combos[c]!;
    const gBit = combo.gopbMember ? 1 : 0;
    comboFixed[c] = combo.fixedCost;
    comboP0[c] = TIER_RANK[combo.adults.tiers[0]] * 2 + gBit;
    comboP1[c] = TIER_RANK[combo.adults.tiers[1]] * 2 + gBit;
    comboP2[c] = TIER_RANK[KID_RATE_TIER[combo.kids[0]]] * 2 + gBit;
    comboP3[c] = TIER_RANK[KID_RATE_TIER[combo.kids[1]]] * 2 + gBit;
    if (combo.adults.kind === 'couple') {
      comboCoupleKind[c] = TIER_RANK[combo.adults.tiers[0]]; // 1=eagle, 2=golden, 3=freedom
    } else {
      comboCoupleKind[c] = 0;
    }
  }

  // Precompute effective per-unit rates for the 8 (tier, gopbMember) slots.
  const opOutRate = new Float64Array(8);
  const opInRate = new Float64Array(8);
  const evOutRate = new Float64Array(8);
  const evInRate = new Float64Array(8);
  const crOutRate = new Float64Array(8);
  const crInRate = new Float64Array(8);
  const indFreeEvCount = new Int32Array(8);

  for (let tIdx = 0; tIdx < TIERS.length; tIdx++) {
    const tier = TIERS[tIdx]!;
    const r = cfg.rates[tier];
    const freeEv = individualFreeEvents(tier, cfg);
    for (let g = 0; g < 2; g++) {
      const slot = tIdx * 2 + g;
      const dEv = tier === 'daily' && g === 1 ? cfg.gopb.dailyEventDiscount : 0;
      const dCr = tier === 'daily' && g === 1 ? cfg.gopb.dailyCourtDiscount : 0;
      opOutRate[slot] = r.opOut;
      opInRate[slot] = r.opIn;
      evOutRate[slot] = Math.max(0, r.evOut - dEv);
      evInRate[slot] = Math.max(0, r.evIn - dEv);
      crOutRate[slot] = Math.max(0, r.crOut - dCr);
      crInRate[slot] = Math.max(0, r.crIn - dCr);
      indFreeEvCount[slot] = freeEv;
    }
  }

  const ebEnabled = cfg.earlyBird.enabled;
  const cplEagleFree = coupleFreeEvents('eagle', cfg);
  const cplGoldenFree = coupleFreeEvents('golden', cfg);

  // Per-person total variable cost (open play + events + per-person courts):
  // - u0NoCredit / u1NoCredit: without individual Early Bird free-event credits (used by couple combos)
  // - u0Ind / u1Ind: with individual Early Bird free-event credits (used by individual adult combos)
  // - u2 / u3: kids (no separate Early Bird free-event pool)
  const u0NoCredit = new Float64Array(8);
  const u1NoCredit = new Float64Array(8);
  const u0Ind = new Float64Array(8);
  const u1Ind = new Float64Array(8);
  const u2 = new Float64Array(8);
  const u3 = new Float64Array(8);
  const personBaseTables = [u0NoCredit, u1NoCredit, u2, u3] as const;

  for (let iter = 0; iter < N; iter++) {
    const year = sampleYear(samplers, L, rng, s.kidsOnlyWithParent);
    if (iter < 25) {
      sampleYears.push(year);
    }

    let a0EvOut = 0;
    let a0EvIn = 0;
    let a1EvOut = 0;
    let a1EvIn = 0;

    for (let p = 0; p < 4; p++) {
      const py = year[p]!;
      const op = splitIndoor(py.openPlay, py.indoorPct);
      const ev = splitIndoor(py.events, py.indoorPct);
      const ct = splitIndoor(py.courtHours, py.indoorPct);

      if (p === 0) {
        a0EvOut = ev.outside;
        a0EvIn = ev.inside;
      } else if (p === 1) {
        a1EvOut = ev.outside;
        a1EvIn = ev.inside;
      }

      const tbl = personBaseTables[p]!;
      for (let slot = 0; slot < 8; slot++) {
        const base =
          op.outside * opOutRate[slot]! +
          op.inside * opInRate[slot]! +
          ev.outside * evOutRate[slot]! +
          ev.inside * evInRate[slot]! +
          ct.outside * crOutRate[slot]! +
          ct.inside * crInRate[slot]!;
        tbl[slot] = base;

        if (p === 0) {
          const fc = indFreeEvCount[slot]!;
          u0Ind[slot] =
            fc > 0
              ? base - freeEventCredit(ev.outside, ev.inside, evOutRate[slot]!, evInRate[slot]!, fc)
              : base;
        } else if (p === 1) {
          const fc = indFreeEvCount[slot]!;
          u1Ind[slot] =
            fc > 0
              ? base - freeEventCredit(ev.outside, ev.inside, evOutRate[slot]!, evInRate[slot]!, fc)
              : base;
        }
      }
    }

    // Shared couple free-event credits for Early Bird (index 1=eagle, 2=golden, 3=freedom=0)
    const cplEagleCredit = ebEnabled
      ? freeEventCredit(
          a0EvOut + a1EvOut,
          a0EvIn + a1EvIn,
          cfg.rates.eagle.evOut,
          cfg.rates.eagle.evIn,
          cplEagleFree,
        )
      : 0;
    const cplGoldenCredit = ebEnabled
      ? freeEventCredit(
          a0EvOut + a1EvOut,
          a0EvIn + a1EvIn,
          cfg.rates.golden.evOut,
          cfg.rates.golden.evIn,
          cplGoldenFree,
        )
      : 0;

    const rowOffset = iter * C;
    let minTotal = Infinity;
    let minFixed = Infinity;
    let minIdx = 0;

    for (let c = 0; c < C; c++) {
      const fixed = comboFixed[c]!;
      const ck = comboCoupleKind[c]!;
      let adultUsage: number;
      if (ck === 0) {
        adultUsage = u0Ind[comboP0[c]!]! + u1Ind[comboP1[c]!]!;
      } else {
        const credit = ck === 1 ? cplEagleCredit : ck === 2 ? cplGoldenCredit : 0;
        adultUsage = u0NoCredit[comboP0[c]!]! + u1NoCredit[comboP1[c]!]! - credit;
      }

      const total = fixed + adultUsage + u2[comboP2[c]!]! + u3[comboP3[c]!]!;
      costs[rowOffset + c] = total;

      if (total < minTotal || (total === minTotal && fixed < minFixed)) {
        minTotal = total;
        minFixed = fixed;
        minIdx = c;
      }
    }

    bestIndex[iter] = minIdx;
    bestCost[iter] = minTotal;
  }

  return {
    combos,
    iterations: N,
    costs,
    bestIndex,
    bestCost,
    sampleYears,
  };
}
