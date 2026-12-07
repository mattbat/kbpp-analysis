import { cloneInput } from './defaults.ts';
import {
  adultSetupFee,
  isSimpleCombo,
  kidOptionFee,
  priceYear,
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

const TIER_LABEL: Record<Tier, string> = {
  daily: 'Daily',
  eagle: 'Eagle',
  golden: 'Golden Eagle',
  freedom: 'Freedom Eagle',
};

const KID_ORDER: Record<KidOption, number> = {
  junior: 3,
  goldenAddOn: 2,
  eagleAddOn: 1,
  daily: 0,
};

const KID_LABEL: Record<KidOption, string> = {
  daily: 'Daily',
  eagleAddOn: 'Eagle add-on',
  goldenAddOn: 'Golden add-on',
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
      if (target.pairWith !== undefined && param !== 'courtHours') {
        lowInput[target.pairWith]![param] = { min: range.min, mode: range.min, max: range.min };
      }
      const rawLow = simulate(lowInput, sensSettings, cfg);
      const lowRes = simpleOnly ? filterSimResult(rawLow, isSimpleCombo) : rawLow;
      const lowStats = winShareOf(lowRes, baselineKeyOrId, groupByHousehold);

      const highInput = cloneInput(input);
      highInput[target.person]![param] = { min: range.max, mode: range.max, max: range.max };
      if (target.pairWith !== undefined && param !== 'courtHours') {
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
    ['Outdoor court (hrs)', fromRates.crOut - toRates.crOut],
    ['Indoor court (hrs)', fromRates.crIn - toRates.crIn],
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
  const d = cfg.gopb.keep ? cfg.gopb.dailyDiscount : 0;
  const dailyEffective = {
    opOut: cfg.rates.daily.opOut,
    opIn: cfg.rates.daily.opIn,
    crOut: Math.max(0, cfg.rates.daily.crOut - d),
    crIn: Math.max(0, cfg.rates.daily.crIn - d),
    evOut: Math.max(0, cfg.rates.daily.evOut - d),
    evIn: Math.max(0, cfg.rates.daily.evIn - d),
  };

  const indDailyToEagle = cfg.individualFee.eagle - cfg.individualFee.daily;
  const indEagleToGolden = cfg.individualFee.golden - cfg.individualFee.eagle;
  const indGoldenToFreedom = cfg.individualFee.freedom - cfg.individualFee.golden;
  const cplEagleToGolden = cfg.coupleFee.golden - cfg.coupleFee.eagle;
  const cplGoldenToFreedom = cfg.coupleFee.freedom - cfg.coupleFee.golden;
  const kidEagleToGolden = cfg.kidFee.goldenAddOn - cfg.kidFee.eagleAddOn;

  const waiveDesc =
    cfg.gopb.coveredRule === 'allPaidAdults'
      ? 'Moving both adults off Daily'
      : 'Moving at least one adult off Daily';
  const gopbNote = cfg.gopb.keep
    ? `Daily event & court rates include $${cfg.gopb.dailyDiscount} GOPB discount. ${waiveDesc} also waives the $${cfg.gopb.familyFee} GOPB family fee.`
    : undefined;

  return [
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
  ];
}
