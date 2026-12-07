import { cloneInput } from './defaults.ts';
import {
  adultSetupFee,
  kidOptionFee,
  priceYear,
  type Combo,
  type PricingConfig,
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

function winShareOf(r: SimResult, comboId: string): { winShare: number; recLabel: string } {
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

  let targetIdx = -1;
  let bestIdx = 0;
  let bestWins = -1;
  let bestSum = Infinity;
  for (let c = 0; c < C; c++) {
    if (r.combos[c]!.id === comboId) {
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

export function sensitivity(
  input: HouseholdInput,
  s: SimSettings,
  cfg: PricingConfig,
  baselineComboId: string,
  iterations = 1000,
): SensitivityRow[] {
  const rows: SensitivityRow[] = [];
  const sensSettings: SimSettings = { ...s, iterations };

  for (let person = 0; person < 4; person++) {
    const pInput = input[person]!;
    for (const param of PARAMS) {
      const range = pInput[param];
      if (range.min >= range.max) {
        continue;
      }

      const lowInput = cloneInput(input);
      lowInput[person]![param] = { min: range.min, mode: range.min, max: range.min };
      const lowRes = simulate(lowInput, sensSettings, cfg);
      const lowStats = winShareOf(lowRes, baselineComboId);

      const highInput = cloneInput(input);
      highInput[person]![param] = { min: range.max, mode: range.max, max: range.max };
      const highRes = simulate(highInput, sensSettings, cfg);
      const highStats = winShareOf(highRes, baselineComboId);

      rows.push({
        person,
        param,
        label: `${pInput.name} · ${PARAM_LABELS[param]}`,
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
