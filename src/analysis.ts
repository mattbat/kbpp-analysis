import { cloneInput } from './defaults.ts';
import {
  adultSetupFee,
  coupleFreeEvents,
  earlyBirdAnnualFactor,
  individualFreeEvents,
  isSimpleCombo,
  KID_RATE_TIER,
  kidOptionFee,
  priceYear,
  splitIndoor,
  TIER_RANK,
  type Combo,
  type KidOption,
  type PricingConfig,
  type Tier,
} from './pricing.ts';
import { cholesky, correlationMatrix, mulberry32 } from './random.ts';
import {
  buildSamplers,
  PARAMS,
  sampleYear,
  simulate,
  type HouseholdInput,
  type ParamKey,
  type SimResult,
  type SimSettings,
} from './simulate.ts';

export interface ComboStats {
  index: number;
  winShare: number;
  winSE: number;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  meanRegret: number;
}

export interface Analysis {
  stats: ComboStats[];
  recommendedIndex: number;
  lowestMeanIndex: number;
  lowestRegretIndex: number;
  optimal: { mean: number; p10: number; median: number; p90: number };
}

export interface HouseholdGroupStats {
  key: string;
  label: string;
  memberIndices: number[];
  /** Representative orientation (lowest mean cost within the symmetric group). */
  repIndex: number;
  fixedCost: number;
  winShare: number;
  winSE: number;
  mean: number;
  median: number;
  p10: number;
  p90: number;
  meanRegret: number;
}

export interface HouseholdAnalysis {
  groups: HouseholdGroupStats[];
  recommendedGroup: HouseholdGroupStats;
  lowestMeanGroup: HouseholdGroupStats;
  lowestRegretGroup: HouseholdGroupStats;
  optimal: Analysis['optimal'];
}

export interface PersonBreakdown {
  fixedAdults: number;
  fixedKids: number;
  gopb: number;
  perPersonUsage: [number, number, number, number];
  court: number;
  total: number;
}

export interface DetailedBreakdown {
  fixedAdults: number;
  fixedKids: number;
  gopb: number;
  fixedTotal: number;
  openPlayOut: number;
  openPlayIn: number;
  eventsOut: number;
  eventsIn: number;
  courtOut: number;
  courtIn: number;
  usageTotal: number;
  total: number;
}

export interface TierDriverSummary {
  tier: Tier;
  shortName: string;
  combo: Combo;
  breakdown: DetailedBreakdown;
}

export interface CapComparison {
  capCombo: Combo;
  capCost: number;
  isRecTheCap: boolean;
  recMean: number;
  recMedian: number;
  recP90: number;
  gapMean: number;
  gapMonthly: number;
  pctOfCap: number;
  p90PctOfCap: number;
  probRecExceedsCap: number;
  meanOverCapWhenExceeded: number;
}

export interface SensitivityRow {
  person: number;
  param: ParamKey;
  label: string;
  winAtMin: number;
  winAtMax: number;
  recAtMinLabel: string;
  recAtMaxLabel: string;
  swing: number;
}

export interface SensitivityOptions {
  adultsTogether?: boolean;
  kidsTogether?: boolean;
  groupByHousehold?: boolean;
  simpleOnly?: boolean;
}

export interface BreakEvenItem {
  activity: string;
  ratePerUnitSaved: number;
  unitsToBreakEven: number;
}

export interface BreakEvenRow {
  from: string;
  to: string;
  feeGap: number;
  note?: string;
  items: BreakEvenItem[];
}

export interface HeadToHeadItem {
  activity: string;
  ratePerUnitSaved: number;
  fullUnitsToBreakEven: number;
  extraUnitsFromModeled: number;
}

export interface HeadToHeadComparison {
  comboA: Combo;
  comboB: Combo;
  meanA: number;
  meanB: number;
  p90A: number;
  p90B: number;
  aWinShare: number;
  bWinShare: number;
  tieShare: number;
  /** comboB.fixedCost - comboA.fixedCost */
  feeGap: number;
  /** meanB - meanA (positive => Plan A cheaper on average; negative => Plan B cheaper on average) */
  netGapMean: number;
  /** Mean variable usage saved per year by choosing Plan B over Plan A */
  variableSavingsMean: number;
  /** Fractional extra play at current mix needed to close netGapMean (null if already cheaper or no savings) */
  extraPlayPctToFlip: number | null;
  items: HeadToHeadItem[];
}

const TIER_LABEL: Record<Tier, string> = {
  daily: 'Daily',
  eagle: 'Eagle',
  golden: 'Golden Eagle',
  freedom: 'Freedom Eagle',
};

const KID_ORDER: Record<KidOption, number> = {
  freedomAddOn: 4,
  junior: 3,
  goldenAddOn: 2,
  eagleAddOn: 1,
  daily: 0,
};

const KID_LABEL: Record<KidOption, string> = {
  daily: 'Daily',
  eagleAddOn: 'Eagle add-on',
  goldenAddOn: 'Golden add-on',
  freedomAddOn: 'Freedom add-on',
  junior: 'Junior',
};

/**
 * Canonical key for a household plan, collapsing symmetric A1/A2 and K1/K2 orientations
 * (e.g., "A1 Freedom + A2 Eagle" and "A1 Eagle + A2 Freedom" share the same key).
 */
export function canonicalComboKey(combo: Combo): string {
  const [a1, a2] = combo.adults.tiers;
  const adultsKey =
    combo.adults.kind === 'couple'
      ? `couple-${a1}`
      : TIER_RANK[a1] >= TIER_RANK[a2]
        ? `ind-${a1}-${a2}`
        : `ind-${a2}-${a1}`;

  const [k1, k2] = combo.kids;
  const kidsKey =
    KID_ORDER[k1] >= KID_ORDER[k2] ? `k-${k1}-${k2}` : `k-${k2}-${k1}`;

  return `${adultsKey}|${kidsKey}|gopb-${combo.gopbPaid}${!combo.gopbMember ? '-none' : ''}`;
}

/** Human-readable household label without A1/A2 or Kid 1/Kid 2 asymmetry. */
export function canonicalComboLabel(combo: Combo): string {
  const [a1, a2] = combo.adults.tiers;
  let adultPart: string;
  if (combo.adults.kind === 'couple') {
    adultPart = `Couple ${TIER_LABEL[a1]}`;
  } else if (a1 === 'daily' && a2 === 'daily') {
    adultPart = 'Daily (both adults)';
  } else {
    const [hi, lo] = TIER_RANK[a1] >= TIER_RANK[a2] ? [a1, a2] : [a2, a1];
    adultPart = `1 ${TIER_LABEL[hi]} + 1 ${TIER_LABEL[lo]}`;
  }

  const [k1, k2] = combo.kids;
  let kidPart: string;
  if (k1 === k2) {
    kidPart = `Kids: ${KID_LABEL[k1]} ×2`;
  } else {
    const [hiK, loK] = KID_ORDER[k1] >= KID_ORDER[k2] ? [k1, k2] : [k2, k1];
    kidPart = `Kids: 1 ${KID_LABEL[hiK]} + 1 ${KID_LABEL[loK]}`;
  }

  let gopbPart = '';
  if (combo.gopbPaid > 0) {
    gopbPart = ` · +GOPB ($${combo.gopbPaid})`;
  } else if (!combo.gopbMember) {
    gopbPart = ' · No GOPB';
  }

  return `${adultPart} · ${kidPart}${gopbPart}`;
}

/**
 * Aggregates per-combo analysis into symmetric household plan groups.
 * Win shares sum across mutually exclusive orientations within each group;
 * cost stats (mean, median, P10, P90, regret) use the group's best-mean orientation.
 */
export function groupAnalysisByHousehold(sim: SimResult, analysis: Analysis): HouseholdAnalysis {
  const byKey = new Map<string, ComboStats[]>();
  for (const st of analysis.stats) {
    const key = canonicalComboKey(sim.combos[st.index]!);
    const list = byKey.get(key);
    if (list) {
      list.push(st);
    } else {
      byKey.set(key, [st]);
    }
  }

  const N = sim.iterations;
  const groups: HouseholdGroupStats[] = [];

  for (const [key, members] of byKey.entries()) {
    let winSum = 0;
    let rep = members[0]!;
    for (const m of members) {
      winSum += m.winShare;
      if (m.mean < rep.mean || (m.mean === rep.mean && m.winShare > rep.winShare)) {
        rep = m;
      }
    }
    const clampedWin = Math.min(1, Math.max(0, winSum));
    const repCombo = sim.combos[rep.index]!;

    groups.push({
      key,
      label: canonicalComboLabel(repCombo),
      memberIndices: members.map((m) => m.index),
      repIndex: rep.index,
      fixedCost: repCombo.fixedCost,
      winShare: clampedWin,
      winSE: Math.sqrt((clampedWin * (1 - clampedWin)) / N),
      mean: rep.mean,
      median: rep.median,
      p10: rep.p10,
      p90: rep.p90,
      meanRegret: rep.meanRegret,
    });
  }

  groups.sort((a, b) => {
    if (b.winShare !== a.winShare) return b.winShare - a.winShare;
    if (a.mean !== b.mean) return a.mean - b.mean;
    return a.repIndex - b.repIndex;
  });

  let lowestMeanGroup = groups[0]!;
  let lowestRegretGroup = groups[0]!;
  for (const g of groups) {
    if (g.mean < lowestMeanGroup.mean) lowestMeanGroup = g;
    if (g.meanRegret < lowestRegretGroup.meanRegret) lowestRegretGroup = g;
  }

  return {
    groups,
    recommendedGroup: groups[0]!,
    lowestMeanGroup,
    lowestRegretGroup,
    optimal: analysis.optimal,
  };
}

/**
 * Filters a completed SimResult to a subset of candidate combos (e.g. simple
 * matching-plan combos) and recomputes per-iteration winners and best costs
 * over that subset without re-running the Monte Carlo draws.
 */
export function filterSimResult(
  r: SimResult,
  predicate: (combo: Combo) => boolean,
): SimResult {
  const keepIndices: number[] = [];
  const combos: Combo[] = [];
  for (let c = 0; c < r.combos.length; c++) {
    const combo = r.combos[c]!;
    if (predicate(combo)) {
      keepIndices.push(c);
      combos.push(combo);
    }
  }

  const origC = r.combos.length;
  const subC = combos.length;
  const N = r.iterations;
  const costs = new Float32Array(N * subC);
  const bestIndex = new Int32Array(N);
  const bestCost = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const origOff = i * origC;
    const subOff = i * subC;
    let minTotal = Infinity;
    let minFixed = Infinity;
    let minIdx = 0;

    for (let sc = 0; sc < subC; sc++) {
      const total = r.costs[origOff + keepIndices[sc]!]!;
      const fixed = combos[sc]!.fixedCost;
      costs[subOff + sc] = total;

      if (total < minTotal || (total === minTotal && fixed < minFixed)) {
        minTotal = total;
        minFixed = fixed;
        minIdx = sc;
      }
    }

    bestIndex[i] = minIdx;
    bestCost[i] = minTotal;
  }

  return {
    combos,
    iterations: N,
    costs,
    bestIndex,
    bestCost,
    sampleYears: r.sampleYears,
  };
}

/** Linear interpolation percentile (R type 7) over a pre-sorted array. */
export function percentile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  if (n === 1) return sorted[0]!;
  const clamped = Math.max(0, Math.min(1, q));
  const pos = clamped * (n - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sorted[lo]! + frac * (sorted[hi]! - sorted[lo]!);
}

export function analyze(r: SimResult): Analysis {
  const C = r.combos.length;
  const N = r.iterations;
  const wins = new Int32Array(C);

  for (let i = 0; i < N; i++) {
    wins[r.bestIndex[i]!]!++;
  }

  const col = new Float64Array(N);
  const stats: ComboStats[] = new Array<ComboStats>(C);

  for (let c = 0; c < C; c++) {
    let sum = 0;
    let sumRegret = 0;
    for (let i = 0; i < N; i++) {
      const cost = r.costs[i * C + c]!;
      col[i] = cost;
      sum += cost;
      const diff = cost - r.bestCost[i]!;
      sumRegret += diff > 0 ? diff : 0;
    }
    col.sort();
    const p = wins[c]! / N;
    stats[c] = {
      index: c,
      winShare: p,
      winSE: Math.sqrt((p * (1 - p)) / N),
      mean: sum / N,
      median: percentile(col, 0.5),
      p10: percentile(col, 0.1),
      p90: percentile(col, 0.9),
      meanRegret: sumRegret / N,
    };
  }

  stats.sort((a, b) => {
    if (b.winShare !== a.winShare) return b.winShare - a.winShare;
    if (a.mean !== b.mean) return a.mean - b.mean;
    return a.index - b.index;
  });

  let lowestMeanIndex = stats[0]!.index;
  let lowestMeanVal = stats[0]!.mean;
  let lowestRegretIndex = stats[0]!.index;
  let lowestRegretVal = stats[0]!.meanRegret;

  for (const s of stats) {
    if (s.mean < lowestMeanVal) {
      lowestMeanVal = s.mean;
      lowestMeanIndex = s.index;
    }
    if (s.meanRegret < lowestRegretVal) {
      lowestRegretVal = s.meanRegret;
      lowestRegretIndex = s.index;
    }
  }

  const bestSorted = Float64Array.from(r.bestCost);
  bestSorted.sort();
  let bestSum = 0;
  for (let i = 0; i < N; i++) {
    bestSum += r.bestCost[i]!;
  }

  return {
    stats,
    recommendedIndex: stats[0]!.index,
    lowestMeanIndex,
    lowestRegretIndex,
    optimal: {
      mean: bestSum / N,
      p10: percentile(bestSorted, 0.1),
      median: percentile(bestSorted, 0.5),
      p90: percentile(bestSorted, 0.9),
    },
  };
}

/**
 * Replays the deterministic seeded simulation for a single combo over all N
 * iterations to compute exact per-person usage and court cost means.
 */
export function meanBreakdown(
  combo: Combo,
  input: HouseholdInput,
  s: SimSettings,
  cfg: PricingConfig,
): PersonBreakdown {
  const L = cholesky(correlationMatrix(s));
  if (!L) {
    throw new Error('Correlation settings are inconsistent');
  }
  const samplers = buildSamplers(input);
  const rng = mulberry32(s.seed);
  const N = s.iterations;

  const usageSums: [number, number, number, number] = [0, 0, 0, 0];
  let courtSum = 0;
  let totalSum = 0;

  for (let i = 0; i < N; i++) {
    const year = sampleYear(samplers, L, rng, s.kidsOnlyWithParent);
    const yc = priceYear(combo, year, cfg);
    usageSums[0] += yc.perPersonUsage[0];
    usageSums[1] += yc.perPersonUsage[1];
    usageSums[2] += yc.perPersonUsage[2];
    usageSums[3] += yc.perPersonUsage[3];
    courtSum += yc.court;
    totalSum += yc.total;
  }

  return {
    fixedAdults: adultSetupFee(combo.adults, cfg),
    fixedKids: kidOptionFee(combo.kids[0], cfg) + kidOptionFee(combo.kids[1], cfg),
    gopb: combo.gopbPaid,
    perPersonUsage: [
      usageSums[0] / N,
      usageSums[1] / N,
      usageSums[2] / N,
      usageSums[3] / N,
    ],
    court: courtSum / N,
    total: totalSum / N,
  };
}

function subtractFreeEventCredit(
  evOut: number,
  evIn: number,
  rateOut: number,
  rateIn: number,
  freeCount: number,
): { outSaved: number; inSaved: number } {
  if (freeCount <= 0) return { outSaved: 0, inSaved: 0 };
  if (rateIn >= rateOut) {
    const usedIn = Math.min(evIn, freeCount);
    const usedOut = Math.min(evOut, freeCount - usedIn);
    return { outSaved: usedOut * rateOut, inSaved: usedIn * rateIn };
  }
  const usedOut = Math.min(evOut, freeCount);
  const usedIn = Math.min(evIn, freeCount - usedOut);
  return { outSaved: usedOut * rateOut, inSaved: usedIn * rateIn };
}

/**
 * Replays the deterministic seeded simulation for one combo to compute exact mean
 * costs broken down by activity (Open Play, Club Events, Court Hours) and Indoor vs Outdoor.
 */
export function activityBreakdown(
  combo: Combo,
  input: HouseholdInput,
  s: SimSettings,
  cfg: PricingConfig,
): DetailedBreakdown {
  const L = cholesky(correlationMatrix(s));
  if (!L) {
    throw new Error('Correlation settings are inconsistent');
  }
  const samplers = buildSamplers(input);
  const rng = mulberry32(s.seed);
  const N = s.iterations;

  const evDisc = (tier: Tier): number =>
    tier === 'daily' && combo.gopbMember ? cfg.gopb.dailyEventDiscount : 0;
  const crDisc = (tier: Tier): number =>
    tier === 'daily' && combo.gopbMember ? cfg.gopb.dailyCourtDiscount : 0;
  const personTiers: [Tier, Tier, Tier, Tier] = [
    combo.adults.tiers[0],
    combo.adults.tiers[1],
    KID_RATE_TIER[combo.kids[0]],
    KID_RATE_TIER[combo.kids[1]],
  ];

  let opOutSum = 0;
  let opInSum = 0;
  let evOutSum = 0;
  let evInSum = 0;
  let crOutSum = 0;
  let crInSum = 0;

  for (let iter = 0; iter < N; iter++) {
    const year = sampleYear(samplers, L, rng, s.kidsOnlyWithParent);
    let a0EvOut = 0;
    let a0EvIn = 0;
    let a1EvOut = 0;
    let a1EvIn = 0;

    for (let i = 0; i < 4; i++) {
      const py = year[i]!;
      const tier = personTiers[i]!;
      const r = cfg.rates[tier];
      const dEv = evDisc(tier);
      const dCr = crDisc(tier);

      const op = splitIndoor(py.openPlay, py.indoorPct);
      const ev = splitIndoor(py.events, py.indoorPct);
      const ct = splitIndoor(py.courtHours, py.indoorPct);

      if (i === 0) {
        a0EvOut = ev.outside;
        a0EvIn = ev.inside;
      } else if (i === 1) {
        a1EvOut = ev.outside;
        a1EvIn = ev.inside;
      }

      const effEvOut = Math.max(0, r.evOut - dEv);
      const effEvIn = Math.max(0, r.evIn - dEv);

      opOutSum += op.outside * r.opOut;
      opInSum += op.inside * r.opIn;
      evOutSum += ev.outside * effEvOut;
      evInSum += ev.inside * effEvIn;

      if (i < 2 && combo.adults.kind === 'individual') {
        const freeEv = individualFreeEvents(tier, cfg);
        const saved = subtractFreeEventCredit(ev.outside, ev.inside, effEvOut, effEvIn, freeEv);
        evOutSum -= saved.outSaved;
        evInSum -= saved.inSaved;
      }

      crOutSum += ct.outside * Math.max(0, r.crOut - dCr);
      crInSum += ct.inside * Math.max(0, r.crIn - dCr);
    }

    if (combo.adults.kind === 'couple' && cfg.earlyBird.enabled) {
      const tier = combo.adults.tiers[0];
      const freeEv = coupleFreeEvents(tier, cfg);
      if (freeEv > 0) {
        const r = cfg.rates[tier];
        const saved = subtractFreeEventCredit(
          a0EvOut + a1EvOut,
          a0EvIn + a1EvIn,
          r.evOut,
          r.evIn,
          freeEv,
        );
        evOutSum -= saved.outSaved;
        evInSum -= saved.inSaved;
      }
    }
  }

  const fixedAdults = adultSetupFee(combo.adults, cfg);
  const fixedKids = kidOptionFee(combo.kids[0], cfg) + kidOptionFee(combo.kids[1], cfg);
  const gopb = combo.gopbPaid;
  const fixedTotal = fixedAdults + fixedKids + gopb;

  const openPlayOut = opOutSum / N;
  const openPlayIn = opInSum / N;
  const eventsOut = evOutSum / N;
  const eventsIn = evInSum / N;
  const courtOut = crOutSum / N;
  const courtIn = crInSum / N;
  const usageTotal = openPlayOut + openPlayIn + eventsOut + eventsIn + courtOut + courtIn;

  return {
    fixedAdults,
    fixedKids,
    gopb,
    fixedTotal,
    openPlayOut,
    openPlayIn,
    eventsOut,
    eventsIn,
    courtOut,
    courtIn,
    usageTotal,
    total: fixedTotal + usageTotal,
  };
}

/**
 * Picks the lowest-mean simple matching plan for each of the 4 adult tiers
 * (Daily, Couple Eagle, Couple Golden Eagle, Couple Freedom Eagle) and computes
 * each tier's detailed activity cost breakdown.
 */
export function tierDriversComparison(
  sim: SimResult,
  input: HouseholdInput,
  s: SimSettings,
  cfg: PricingConfig,
): TierDriverSummary[] {
  const C = sim.combos.length;
  const N = sim.iterations;
  const simpleIndices: number[] = [];
  for (let c = 0; c < C; c++) {
    if (isSimpleCombo(sim.combos[c]!)) {
      simpleIndices.push(c);
    }
  }

  const tierMeta: Array<{ tier: Tier; shortName: string }> = [
    { tier: 'daily', shortName: 'Daily (both)' },
    { tier: 'eagle', shortName: 'Couple Eagle' },
    { tier: 'golden', shortName: 'Couple Golden' },
    { tier: 'freedom', shortName: 'Couple Freedom (Cap)' },
  ];

  const out: TierDriverSummary[] = [];

  for (const { tier, shortName } of tierMeta) {
    let bestCombo: Combo | null = null;
    let bestMean = Infinity;

    for (const c of simpleIndices) {
      const combo = sim.combos[c]!;
      if (combo.adults.tiers[0] !== tier) continue;
      // For Freedom Cap, specifically prefer the all-you-can-play Freedom kid add-on if available.
      if (
        tier === 'freedom' &&
        cfg.freedomAllowsFreedomAddOn &&
        combo.kids[0] === 'freedomAddOn'
      ) {
        bestCombo = combo;
        break;
      }

      let sum = 0;
      for (let i = 0; i < N; i++) {
        sum += sim.costs[i * C + c]!;
      }
      const mean = sum / N;
      if (mean < bestMean) {
        bestMean = mean;
        bestCombo = combo;
      }
    }

    if (bestCombo) {
      out.push({
        tier,
        shortName,
        combo: bestCombo,
        breakdown: activityBreakdown(bestCombo, input, s, cfg),
      });
    }
  }

  return out;
}

/**
 * Compares the recommended plan against the All-You-Can-Play Cap
 * (Couple Freedom Eagle + Freedom kid add-ons ×2, or best Couple Freedom if disabled).
 */
export function compareToAllYouCanPlayCap(
  sim: SimResult,
  recComboIndex: number,
): CapComparison | null {
  const C = sim.combos.length;
  const N = sim.iterations;

  let capIdx = sim.combos.findIndex(
    (c) =>
      c.adults.kind === 'couple' &&
      c.adults.tiers[0] === 'freedom' &&
      c.kids[0] === 'freedomAddOn' &&
      c.kids[1] === 'freedomAddOn',
  );
  if (capIdx < 0) {
    capIdx = sim.combos.findIndex(
      (c) =>
        c.adults.kind === 'couple' &&
        c.adults.tiers[0] === 'freedom' &&
        c.kids[0] === 'goldenAddOn' &&
        c.kids[1] === 'goldenAddOn',
    );
  }
  if (capIdx < 0) return null;

  const capCombo = sim.combos[capIdx]!;
  const recCosts = new Float64Array(N);
  let recSum = 0;
  let capSum = 0;
  let exceedCount = 0;
  let exceedSum = 0;

  for (let i = 0; i < N; i++) {
    const rc = sim.costs[i * C + recComboIndex]!;
    const cc = sim.costs[i * C + capIdx]!;
    recCosts[i] = rc;
    recSum += rc;
    capSum += cc;
    if (rc > cc) {
      exceedCount++;
      exceedSum += rc - cc;
    }
  }

  recCosts.sort();
  const capCost = capSum / N;
  const recMean = recSum / N;
  const recMedian = percentile(recCosts, 0.5);
  const recP90 = percentile(recCosts, 0.9);
  const gapMean = capCost - recMean;

  return {
    capCombo,
    capCost,
    isRecTheCap: recComboIndex === capIdx,
    recMean,
    recMedian,
    recP90,
    gapMean,
    gapMonthly: gapMean / 12,
    pctOfCap: capCost > 0 ? recMean / capCost : 1,
    p90PctOfCap: capCost > 0 ? recP90 / capCost : 1,
    probRecExceedsCap: exceedCount / N,
    meanOverCapWhenExceeded: exceedCount > 0 ? exceedSum / exceedCount : 0,
  };
}

export function histogram(
  values: ArrayLike<number>,
  bins: number,
  min: number,
  max: number,
): number[] {
  const counts = new Array<number>(bins).fill(0);
  if (bins <= 0 || values.length === 0) return counts;
  const span = max - min;
  if (span <= 0) {
    counts[0] = values.length;
    return counts;
  }
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    let idx = Math.floor(((v - min) / span) * bins);
    if (idx < 0) idx = 0;
    if (idx >= bins) idx = bins - 1;
    counts[idx]!++;
  }
  return counts;
}

const PARAM_LABELS: Record<ParamKey, string> = {
  openPlay: 'Open play',
  events: 'Events',
  courtHours: 'Court hrs',
  indoorPct: '% Indoor',
};

function winShareOf(
  r: SimResult,
  baselineKeyOrId: string,
  groupByHousehold: boolean,
): { winShare: number; recLabel: string } {
  const C = r.combos.length;
  const N = r.iterations;
  const wins = new Int32Array(C);
  const sums = new Float64Array(C);
  for (let i = 0; i < N; i++) {
    wins[r.bestIndex[i]!]!++;
    const off = i * C;
    for (let c = 0; c < C; c++) {
      sums[c] = sums[c]! + r.costs[off + c]!;
    }
  }

  if (!groupByHousehold) {
    let targetIdx = -1;
    let bestIdx = 0;
    let bestWins = -1;
    let bestSum = Infinity;
    for (let c = 0; c < C; c++) {
      if (r.combos[c]!.id === baselineKeyOrId) {
        targetIdx = c;
      }
      const w = wins[c]!;
      const sum = sums[c]!;
      if (w > bestWins || (w === bestWins && sum < bestSum)) {
        bestWins = w;
        bestSum = sum;
        bestIdx = c;
      }
    }
    return {
      winShare: targetIdx >= 0 ? wins[targetIdx]! / N : 0,
      recLabel: r.combos[bestIdx]!.label,
    };
  }

  // Group wins by canonical household key
  const groupWins = new Map<string, { wins: number; bestSum: number; label: string }>();
  for (let c = 0; c < C; c++) {
    const combo = r.combos[c]!;
    const key = canonicalComboKey(combo);
    const w = wins[c]!;
    const sum = sums[c]!;
    const existing = groupWins.get(key);
    if (existing) {
      existing.wins += w;
      if (sum < existing.bestSum) existing.bestSum = sum;
    } else {
      groupWins.set(key, { wins: w, bestSum: sum, label: canonicalComboLabel(combo) });
    }
  }

  let bestLabel = '';
  let bestWins = -1;
  let bestSum = Infinity;
  for (const g of groupWins.values()) {
    if (g.wins > bestWins || (g.wins === bestWins && g.bestSum < bestSum)) {
      bestWins = g.wins;
      bestSum = g.bestSum;
      bestLabel = g.label;
    }
  }

  const target = groupWins.get(baselineKeyOrId);
  return {
    winShare: target ? target.wins / N : 0,
    recLabel: bestLabel,
  };
}

export function sensitivity(
  input: HouseholdInput,
  s: SimSettings,
  cfg: PricingConfig,
  baselineKeyOrId: string,
  iterations = 1000,
  options: SensitivityOptions = {},
): SensitivityRow[] {
  const adultsTogether = options.adultsTogether ?? false;
  const kidsTogether = options.kidsTogether ?? false;
  const simpleOnly = options.simpleOnly ?? false;
  const groupByHousehold = simpleOnly ? false : (options.groupByHousehold ?? false);

  const rows: SensitivityRow[] = [];
  const sensSettings: SimSettings = { ...s, iterations };

  const targets: Array<{ person: number; pairWith?: number; name: string }> = [];
  if (adultsTogether) {
    targets.push({ person: 0, pairWith: 1, name: 'Adults (Both)' });
  } else {
    targets.push({ person: 0, name: input[0].name });
    targets.push({ person: 1, name: input[1].name });
  }
  if (kidsTogether) {
    targets.push({ person: 2, pairWith: 3, name: 'Kids (Both)' });
  } else {
    targets.push({ person: 2, name: input[2].name });
    targets.push({ person: 3, name: input[3].name });
  }

  for (const target of targets) {
    const pInput = input[target.person]!;
    for (const param of PARAMS) {
      const range = pInput[param];
      if (range.min >= range.max) {
        continue;
      }

      const lowInput = cloneInput(input);
      lowInput[target.person]![param] = { min: range.min, mode: range.min, max: range.min };
      if (target.pairWith !== undefined) {
        lowInput[target.pairWith]![param] = { min: range.min, mode: range.min, max: range.min };
      }
      const rawLow = simulate(lowInput, sensSettings, cfg);
      const lowRes = simpleOnly ? filterSimResult(rawLow, isSimpleCombo) : rawLow;
      const lowStats = winShareOf(lowRes, baselineKeyOrId, groupByHousehold);

      const highInput = cloneInput(input);
      highInput[target.person]![param] = { min: range.max, mode: range.max, max: range.max };
      if (target.pairWith !== undefined) {
        highInput[target.pairWith]![param] = { min: range.max, mode: range.max, max: range.max };
      }
      const rawHigh = simulate(highInput, sensSettings, cfg);
      const highRes = simpleOnly ? filterSimResult(rawHigh, isSimpleCombo) : rawHigh;
      const highStats = winShareOf(highRes, baselineKeyOrId, groupByHousehold);

      rows.push({
        person: target.person,
        param,
        label: `${target.name} · ${PARAM_LABELS[param]}`,
        winAtMin: lowStats.winShare,
        winAtMax: highStats.winShare,
        recAtMinLabel: lowStats.recLabel,
        recAtMaxLabel: highStats.recLabel,
        swing: Math.abs(highStats.winShare - lowStats.winShare),
      });
    }
  }

  rows.sort((a, b) => b.swing - a.swing);
  return rows;
}

function buildBreakEvenItems(
  feeGap: number,
  fromRates: { opOut: number; opIn: number; crOut: number; crIn: number; evOut: number; evIn: number },
  toRates: { opOut: number; opIn: number; crOut: number; crIn: number; evOut: number; evIn: number },
): BreakEvenItem[] {
  const pairs: Array<[string, number]> = [
    ['Outdoor open play (sessions)', fromRates.opOut - toRates.opOut],
    ['Indoor open play (sessions)', fromRates.opIn - toRates.opIn],
    ['Outdoor court (per-person hrs)', fromRates.crOut - toRates.crOut],
    ['Indoor court (per-person hrs)', fromRates.crIn - toRates.crIn],
    ['Outdoor club events', fromRates.evOut - toRates.evOut],
    ['Indoor club events', fromRates.evIn - toRates.evIn],
  ];

  const items: BreakEvenItem[] = [];
  for (const [activity, diff] of pairs) {
    if (diff > 0 && feeGap > 0) {
      items.push({
        activity,
        ratePerUnitSaved: diff,
        unitsToBreakEven: feeGap / diff,
      });
    }
  }
  return items;
}

export function breakEvens(cfg: PricingConfig): BreakEvenRow[] {
  const dEv = cfg.gopb.keep ? cfg.gopb.dailyEventDiscount : 0;
  const dCr = cfg.gopb.keep ? cfg.gopb.dailyCourtDiscount : 0;
  const factor = earlyBirdAnnualFactor(cfg);
  const dailyEffective = {
    opOut: cfg.rates.daily.opOut,
    opIn: cfg.rates.daily.opIn,
    crOut: Math.max(0, cfg.rates.daily.crOut - dCr),
    crIn: Math.max(0, cfg.rates.daily.crIn - dCr),
    evOut: Math.max(0, cfg.rates.daily.evOut - dEv),
    evIn: Math.max(0, cfg.rates.daily.evIn - dEv),
  };

  const famEagleFee = (cfg.coupleFee.eagle + 2 * cfg.kidFee.eagleAddOn) * factor;
  const famGoldenFee = (cfg.coupleFee.golden + 2 * cfg.kidFee.goldenAddOn) * factor;
  const famFreedomFee = (cfg.coupleFee.freedom + 2 * cfg.kidFee.freedomAddOn) * factor;

  const indDailyToEagle = (cfg.individualFee.eagle - cfg.individualFee.daily) * factor;
  const indEagleToGolden = (cfg.individualFee.golden - cfg.individualFee.eagle) * factor;
  const indGoldenToFreedom = (cfg.individualFee.freedom - cfg.individualFee.golden) * factor;
  const cplEagleToGolden = (cfg.coupleFee.golden - cfg.coupleFee.eagle) * factor;
  const cplGoldenToFreedom = (cfg.coupleFee.freedom - cfg.coupleFee.golden) * factor;
  const kidEagleToGolden = (cfg.kidFee.goldenAddOn - cfg.kidFee.eagleAddOn) * factor;
  const kidGoldenToFreedom = (cfg.kidFee.freedomAddOn - cfg.kidFee.goldenAddOn) * factor;

  const waiveDesc =
    cfg.gopb.coveredRule === 'allPaidAdults'
      ? 'Moving both adults off Daily'
      : 'Moving at least one adult off Daily';
  const gopbNote = cfg.gopb.keep
    ? `Daily rates include GOPB discounts ($${cfg.gopb.dailyEventDiscount} events, $${cfg.gopb.dailyCourtDiscount.toFixed(2)}/hr courts). ${waiveDesc} also waives the $${cfg.gopb.familyFee} GOPB family fee.`
    : undefined;

  const ebNote = cfg.earlyBird.enabled
    ? `Annualized for Phase 1 Early Bird (${12 + cfg.earlyBird.bonusMonths} mo for price of 12). Free club events further favor Eagle/Golden.`
    : 'Combined household units across both adults and both kids.';

  const rows: BreakEvenRow[] = [];

  if (cfg.freedomAllowsFreedomAddOn && famFreedomFee > famEagleFee) {
    rows.push({
      from: 'Family Eagle (Couple + 2× Eagle kids)',
      to: 'Family Freedom (Couple + 2× Freedom kids)',
      feeGap: famFreedomFee - famEagleFee,
      note: ebNote,
      items: buildBreakEvenItems(famFreedomFee - famEagleFee, cfg.rates.eagle, cfg.rates.freedom),
    });
  }

  if (famGoldenFee > famEagleFee) {
    rows.push({
      from: 'Family Eagle (Couple + 2× Eagle kids)',
      to: 'Family Golden (Couple + 2× Golden kids)',
      feeGap: famGoldenFee - famEagleFee,
      note: ebNote,
      items: buildBreakEvenItems(famGoldenFee - famEagleFee, cfg.rates.eagle, cfg.rates.golden),
    });
  }

  if (cfg.freedomAllowsFreedomAddOn && famFreedomFee > famGoldenFee) {
    rows.push({
      from: 'Family Golden (Couple + 2× Golden kids)',
      to: 'Family Freedom (Couple + 2× Freedom kids)',
      feeGap: famFreedomFee - famGoldenFee,
      note: ebNote,
      items: buildBreakEvenItems(famFreedomFee - famGoldenFee, cfg.rates.golden, cfg.rates.freedom),
    });
  }

  rows.push(
    {
      from: 'Individual Daily',
      to: 'Individual Eagle',
      feeGap: indDailyToEagle,
      note: gopbNote,
      items: buildBreakEvenItems(indDailyToEagle, dailyEffective, cfg.rates.eagle),
    },
    {
      from: 'Individual Eagle',
      to: 'Individual Golden Eagle',
      feeGap: indEagleToGolden,
      items: buildBreakEvenItems(indEagleToGolden, cfg.rates.eagle, cfg.rates.golden),
    },
    {
      from: 'Individual Golden Eagle',
      to: 'Individual Freedom Eagle',
      feeGap: indGoldenToFreedom,
      items: buildBreakEvenItems(indGoldenToFreedom, cfg.rates.golden, cfg.rates.freedom),
    },
    {
      from: 'Couple Eagle',
      to: 'Couple Golden Eagle',
      feeGap: cplEagleToGolden,
      items: buildBreakEvenItems(cplEagleToGolden, cfg.rates.eagle, cfg.rates.golden),
    },
    {
      from: 'Couple Golden Eagle',
      to: 'Couple Freedom Eagle',
      feeGap: cplGoldenToFreedom,
      items: buildBreakEvenItems(cplGoldenToFreedom, cfg.rates.golden, cfg.rates.freedom),
    },
    {
      from: 'Kid Eagle add-on',
      to: 'Kid Golden add-on',
      feeGap: kidEagleToGolden,
      items: buildBreakEvenItems(kidEagleToGolden, cfg.rates.eagle, cfg.rates.golden),
    },
  );

  if (cfg.freedomAllowsFreedomAddOn && kidGoldenToFreedom > 0) {
    rows.push({
      from: 'Kid Golden add-on',
      to: 'Kid Freedom add-on',
      feeGap: kidGoldenToFreedom,
      items: buildBreakEvenItems(kidGoldenToFreedom, cfg.rates.golden, cfg.rates.freedom),
    });
  }

  return rows;
}

function effectiveAdultRates(combo: Combo, cfg: PricingConfig) {
  const tier = combo.adults.tiers[0];
  const r = cfg.rates[tier];
  const dEv = tier === 'daily' && combo.gopbMember ? cfg.gopb.dailyEventDiscount : 0;
  const dCr = tier === 'daily' && combo.gopbMember ? cfg.gopb.dailyCourtDiscount : 0;
  return {
    opOut: r.opOut,
    opIn: r.opIn,
    crOut: Math.max(0, r.crOut - dCr),
    crIn: Math.max(0, r.crIn - dCr),
    evOut: Math.max(0, r.evOut - dEv),
    evIn: Math.max(0, r.evIn - dEv),
  };
}

/**
 * Head-to-head break-even comparison between any two plans in `sim` (for example,
 * Couple Eagle + Eagle kids vs Couple Freedom + Freedom kids).
 */
export function headToHeadBreakEven(
  sim: SimResult,
  idxA: number,
  idxB: number,
  cfg: PricingConfig,
): HeadToHeadComparison {
  const C = sim.combos.length;
  const N = sim.iterations;
  const comboA = sim.combos[idxA]!;
  const comboB = sim.combos[idxB]!;

  const arrA = new Float64Array(N);
  const arrB = new Float64Array(N);
  let sumA = 0;
  let sumB = 0;
  let aWins = 0;
  let bWins = 0;
  let ties = 0;

  for (let i = 0; i < N; i++) {
    const ca = sim.costs[i * C + idxA]!;
    const cb = sim.costs[i * C + idxB]!;
    arrA[i] = ca;
    arrB[i] = cb;
    sumA += ca;
    sumB += cb;
    if (ca < cb - 1e-6) aWins++;
    else if (cb < ca - 1e-6) bWins++;
    else ties++;
  }

  arrA.sort();
  arrB.sort();
  const meanA = sumA / N;
  const meanB = sumB / N;
  const p90A = percentile(arrA, 0.9);
  const p90B = percentile(arrB, 0.9);

  const feeGap = comboB.fixedCost - comboA.fixedCost;
  const netGapMean = meanB - meanA;
  const varA = Math.max(0, meanA - comboA.fixedCost);
  const varB = Math.max(0, meanB - comboB.fixedCost);
  const variableSavingsMean = varA - varB;

  const extraPlayPctToFlip =
    netGapMean > 0 && variableSavingsMean > 0.01 ? netGapMean / variableSavingsMean : null;

  // Compute per-activity break-even thresholds using the adult tier rates of A vs B.
  const rA = effectiveAdultRates(comboA, cfg);
  const rB = effectiveAdultRates(comboB, cfg);
  const pairs: Array<[string, number]> = [
    ['Outdoor open play (player-sessions)', rA.opOut - rB.opOut],
    ['Indoor open play (player-sessions)', rA.opIn - rB.opIn],
    ['Outdoor court (per-person hrs)', rA.crOut - rB.crOut],
    ['Indoor court (per-person hrs)', rA.crIn - rB.crIn],
    ['Outdoor club events (player-events)', rA.evOut - rB.evOut],
    ['Indoor club events (player-events)', rA.evIn - rB.evIn],
  ];

  const items: HeadToHeadItem[] = [];
  if (feeGap > 0) {
    for (const [activity, diff] of pairs) {
      if (diff > 0) {
        items.push({
          activity,
          ratePerUnitSaved: diff,
          fullUnitsToBreakEven: feeGap / diff,
          extraUnitsFromModeled: netGapMean > 0 ? netGapMean / diff : 0,
        });
      }
    }
  }

  return {
    comboA,
    comboB,
    meanA,
    meanB,
    p90A,
    p90B,
    aWinShare: aWins / N,
    bWinShare: bWins / N,
    tieShare: ties / N,
    feeGap,
    netGapMean,
    variableSavingsMean,
    extraPlayPctToFlip,
    items,
  };
}
