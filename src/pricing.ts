export type Tier = 'daily' | 'eagle' | 'golden' | 'freedom';
export const TIERS: readonly Tier[] = ['daily', 'eagle', 'golden', 'freedom'];
export const TIER_RANK: Record<Tier, number> = {
  daily: 0,
  eagle: 1,
  golden: 2,
  freedom: 3,
};
export type PaidTier = Exclude<Tier, 'daily'>;
export const PAID_TIERS: readonly PaidTier[] = ['eagle', 'golden', 'freedom'];

/**
 * Per-person usage rates (USD).
 * Court reservation rates (crOut / crIn) are per player per hour (full court ÷ 4).
 */
export interface UsageRates {
  opOut: number;
  opIn: number;
  crOut: number;
  crIn: number;
  evOut: number;
  evIn: number;
}

export interface EarlyBirdConfig {
  enabled: boolean;
  /** Bonus months added to a 12-month membership (Phase 1 = 2 -> 14 months for price of 12). */
  bonusMonths: number;
  freeEvents: {
    eagleInd: number;
    eagleCouple: number;
    goldenInd: number;
    goldenCouple: number;
  };
}

export interface PricingConfig {
  rates: Record<Tier, UsageRates>;
  individualFee: Record<Tier, number>;
  coupleFee: Record<PaidTier, number>;
  kidFee: {
    eagleAddOn: number;
    goldenAddOn: number;
    freedomAddOn: number;
    junior: number;
  };
  gopb: {
    keep: boolean;
    familyFee: number;
    dailyEventDiscount: number;
    dailyCourtDiscount: number;
    coveredRule: 'allPaidAdults' | 'anyPaidAdult';
  };
  earlyBird: EarlyBirdConfig;
  freedomAllowsGoldenAddOn: boolean;
  freedomAllowsFreedomAddOn: boolean;
}

/** Source: kickingbirdpickleplaza.com (/join, /early-bird-members, /questions) + Town Hall, as of 2026-12-29. */
export const DEFAULT_PRICING: PricingConfig = {
  rates: {
    daily: { opOut: 5, opIn: 10, crOut: 2.5, crIn: 5, evOut: 10, evIn: 15 },
    eagle: { opOut: 0, opIn: 3, crOut: 1, crIn: 2, evOut: 3, evIn: 5 },
    golden: { opOut: 0, opIn: 0, crOut: 1, crIn: 1, evOut: 3, evIn: 3 },
    freedom: { opOut: 0, opIn: 0, crOut: 0, crIn: 0, evOut: 0, evIn: 0 },
  },
  individualFee: {
    daily: 0,
    eagle: 420,
    golden: 720,
    freedom: 960,
  },
  coupleFee: {
    eagle: 815,
    golden: 1390,
    freedom: 1845,
  },
  kidFee: {
    eagleAddOn: 50,
    goldenAddOn: 100,
    freedomAddOn: 150,
    junior: 300,
  },
  gopb: {
    keep: true,
    familyFee: 80,
    dailyEventDiscount: 2,
    dailyCourtDiscount: 0.5,
    coveredRule: 'allPaidAdults',
  },
  earlyBird: {
    enabled: false,
    bonusMonths: 2,
    freeEvents: {
      eagleInd: 3,
      eagleCouple: 5,
      goldenInd: 6,
      goldenCouple: 9,
    },
  },
  freedomAllowsGoldenAddOn: true,
  freedomAllowsFreedomAddOn: true,
};

export type KidOption = 'daily' | 'eagleAddOn' | 'goldenAddOn' | 'freedomAddOn' | 'junior';
export const KID_RATE_TIER: Record<KidOption, Tier> = {
  daily: 'daily',
  eagleAddOn: 'eagle',
  goldenAddOn: 'golden',
  freedomAddOn: 'freedom',
  junior: 'golden',
};

export interface AdultSetup {
  kind: 'couple' | 'individual';
  tiers: [Tier, Tier];
}

export interface Combo {
  id: string;
  label: string;
  adults: AdultSetup;
  kids: [KidOption, KidOption];
  gopbPaid: number;
  gopbMember: boolean;
  /** Effective annualized fixed cost (annualized by 12/(12+bonusMonths) on KBPP fees when Early Bird is on). */
  fixedCost: number;
}

/** One simulated (or hand-entered) year for one person. Counts are integers. */
export interface PersonYear {
  openPlay: number;
  events: number;
  courtHours: number;
  indoorPct: number; // 0..100
}

export type HouseholdYear = [PersonYear, PersonYear, PersonYear, PersonYear]; // [A1, A2, K1, K2]

export interface YearCost {
  total: number;
  fixed: number;
  /** Open play + club events usage cost per person (after any Early Bird free-event credit). */
  perPersonUsage: [number, number, number, number];
  /** Per-person reserved court fees. */
  perPersonCourt: [number, number, number, number];
  /** Sum of perPersonCourt across all 4 household members. */
  court: number;
}

const TIER_LABEL: Record<Tier, string> = {
  daily: 'Daily',
  eagle: 'Eagle',
  golden: 'Golden Eagle',
  freedom: 'Freedom Eagle',
};

const KID_LABEL: Record<KidOption, string> = {
  daily: 'Daily',
  eagleAddOn: 'Eagle add-on',
  goldenAddOn: 'Golden add-on',
  freedomAddOn: 'Freedom add-on',
  junior: 'Junior',
};

export function clonePricing(cfg: PricingConfig): PricingConfig {
  return {
    rates: {
      daily: { ...cfg.rates.daily },
      eagle: { ...cfg.rates.eagle },
      golden: { ...cfg.rates.golden },
      freedom: { ...cfg.rates.freedom },
    },
    individualFee: { ...cfg.individualFee },
    coupleFee: { ...cfg.coupleFee },
    kidFee: { ...cfg.kidFee },
    gopb: { ...cfg.gopb },
    earlyBird: {
      enabled: cfg.earlyBird.enabled,
      bonusMonths: cfg.earlyBird.bonusMonths,
      freeEvents: { ...cfg.earlyBird.freeEvents },
    },
    freedomAllowsGoldenAddOn: cfg.freedomAllowsGoldenAddOn,
    freedomAllowsFreedomAddOn: cfg.freedomAllowsFreedomAddOn,
  };
}

/** Annualization factor for Early Bird bonus months (e.g. 12/14 for 2 free months). */
export function earlyBirdAnnualFactor(cfg: PricingConfig): number {
  if (!cfg.earlyBird.enabled || cfg.earlyBird.bonusMonths <= 0) {
    return 1;
  }
  return 12 / (12 + cfg.earlyBird.bonusMonths);
}

export function enumerateAdultSetups(): AdultSetup[] {
  const setups: AdultSetup[] = [];
  for (const t of PAID_TIERS) {
    setups.push({ kind: 'couple', tiers: [t, t] });
  }
  for (const t1 of TIERS) {
    for (const t2 of TIERS) {
      if (t1 === t2 && t1 !== 'daily') {
        continue;
      }
      setups.push({ kind: 'individual', tiers: [t1, t2] });
    }
  }
  return setups;
}

export function eligibleKidOptions(adults: AdultSetup, cfg: PricingConfig): KidOption[] {
  const [a1, a2] = adults.tiers;
  const opts: KidOption[] = ['daily'];

  const hasAnyPaid = a1 !== 'daily' || a2 !== 'daily';
  if (hasAnyPaid) {
    opts.push('eagleAddOn');
  }

  const hasGolden = a1 === 'golden' || a2 === 'golden';
  const hasFreedom = a1 === 'freedom' || a2 === 'freedom';

  // List freedomAddOn before goldenAddOn so at equal cost/fixedCost, Freedom add-on wins ties.
  if (cfg.freedomAllowsFreedomAddOn && hasFreedom) {
    opts.push('freedomAddOn');
  }

  if (hasGolden || (cfg.freedomAllowsGoldenAddOn && hasFreedom)) {
    opts.push('goldenAddOn');
  }

  opts.push('junior');
  return opts;
}

/** Effective annualized kid fee (attached add-ons share the parent's Early Bird 14-month term). */
export function kidOptionFee(opt: KidOption, cfg: PricingConfig): number {
  const factor = earlyBirdAnnualFactor(cfg);
  switch (opt) {
    case 'daily':
      return 0;
    case 'eagleAddOn':
      return cfg.kidFee.eagleAddOn * factor;
    case 'goldenAddOn':
      return cfg.kidFee.goldenAddOn * factor;
    case 'freedomAddOn':
      return cfg.kidFee.freedomAddOn * factor;
    case 'junior':
      // Standalone Junior membership is not listed in Phase 1 Early Bird deals.
      return cfg.kidFee.junior;
  }
}

/** Effective annualized adult membership fee (scales paid KBPP plans by 12/(12+bonusMonths) when Early Bird is on). */
export function adultSetupFee(adults: AdultSetup, cfg: PricingConfig): number {
  const factor = earlyBirdAnnualFactor(cfg);
  const [t1, t2] = adults.tiers;
  if (adults.kind === 'couple') {
    return cfg.coupleFee[t1 as PaidTier] * factor;
  }
  const f1 = t1 === 'daily' ? cfg.individualFee.daily : cfg.individualFee[t1] * factor;
  const f2 = t2 === 'daily' ? cfg.individualFee.daily : cfg.individualFee[t2] * factor;
  return f1 + f2;
}

function formatComboLabel(
  adults: AdultSetup,
  kids: [KidOption, KidOption],
  gopbPaid: number,
  gopbMember: boolean,
): string {
  const [t1, t2] = adults.tiers;
  let adultPart: string;
  if (adults.kind === 'couple') {
    adultPart = `Couple ${TIER_LABEL[t1]}`;
  } else if (t1 === 'daily' && t2 === 'daily') {
    adultPart = 'Daily (both adults)';
  } else {
    adultPart = `A1 ${TIER_LABEL[t1]} + A2 ${TIER_LABEL[t2]}`;
  }

  const [k1, k2] = kids;
  const kidPart =
    k1 === k2
      ? `Kids: ${KID_LABEL[k1]} ×2`
      : `Kid 1: ${KID_LABEL[k1]} · Kid 2: ${KID_LABEL[k2]}`;

  let gopbPart = '';
  if (gopbPaid > 0) {
    gopbPart = ` · +GOPB ($${gopbPaid})`;
  } else if (!gopbMember) {
    gopbPart = ' · No GOPB';
  }

  return `${adultPart} · ${kidPart}${gopbPart}`;
}

export function enumerateCombos(cfg: PricingConfig): Combo[] {
  const setups = enumerateAdultSetups();
  const combos: Combo[] = [];

  for (const adults of setups) {
    const [a1, a2] = adults.tiers;
    const kidOpts = eligibleKidOptions(adults, cfg);
    const covered =
      cfg.gopb.coveredRule === 'allPaidAdults'
        ? a1 !== 'daily' && a2 !== 'daily'
        : a1 !== 'daily' || a2 !== 'daily';

    const gopbVariants: Array<{ gopbPaid: number; gopbMember: boolean }> = covered
      ? [{ gopbPaid: 0, gopbMember: true }]
      : cfg.gopb.keep
        ? [{ gopbPaid: cfg.gopb.familyFee, gopbMember: true }]
        : [
            { gopbPaid: cfg.gopb.familyFee, gopbMember: true },
            { gopbPaid: 0, gopbMember: false },
          ];

    const baseAdultFee = adultSetupFee(adults, cfg);
    const adultKey =
      adults.kind === 'couple' ? `couple-${a1}` : `ind-${a1}-${a2}`;

    for (const k1 of kidOpts) {
      const k1Fee = kidOptionFee(k1, cfg);
      for (const k2 of kidOpts) {
        const k2Fee = kidOptionFee(k2, cfg);
        for (const v of gopbVariants) {
          const id = `${adultKey}|k1-${k1}|k2-${k2}|gopb-${v.gopbPaid}${!v.gopbMember ? '-none' : ''}`;
          const fixedCost = baseAdultFee + k1Fee + k2Fee + v.gopbPaid;
          combos.push({
            id,
            label: formatComboLabel(adults, [k1, k2], v.gopbPaid, v.gopbMember),
            adults,
            kids: [k1, k2],
            gopbPaid: v.gopbPaid,
            gopbMember: v.gopbMember,
            fixedCost,
          });
        }
      }
    }
  }

  return combos;
}

export function isSimpleCombo(combo: Combo): boolean {
  const sameAdults =
    combo.adults.kind === 'couple' ||
    (combo.adults.tiers[0] === 'daily' && combo.adults.tiers[1] === 'daily');
  const sameKids = combo.kids[0] === combo.kids[1];
  return sameAdults && sameKids;
}

export function splitIndoor(n: number, indoorPct: number): { inside: number; outside: number } {
  const inside = Math.round((n * indoorPct) / 100);
  return { inside, outside: n - inside };
}

/**
 * Computes event fee credit from `freeCount` bonus club events by crediting the
 * highest-priced events first (typically indoor before outdoor).
 */
export function freeEventCredit(
  evOut: number,
  evIn: number,
  rateOut: number,
  rateIn: number,
  freeCount: number,
): number {
  if (freeCount <= 0) return 0;
  if (rateIn >= rateOut) {
    const usedIn = Math.min(evIn, freeCount);
    const usedOut = Math.min(evOut, freeCount - usedIn);
    return usedIn * rateIn + usedOut * rateOut;
  }
  const usedOut = Math.min(evOut, freeCount);
  const usedIn = Math.min(evIn, freeCount - usedOut);
  return usedOut * rateOut + usedIn * rateIn;
}

export function individualFreeEvents(tier: Tier, cfg: PricingConfig): number {
  if (!cfg.earlyBird.enabled) return 0;
  if (tier === 'eagle') return cfg.earlyBird.freeEvents.eagleInd;
  if (tier === 'golden') return cfg.earlyBird.freeEvents.goldenInd;
  return 0;
}

export function coupleFreeEvents(tier: Tier, cfg: PricingConfig): number {
  if (!cfg.earlyBird.enabled) return 0;
  if (tier === 'eagle') return cfg.earlyBird.freeEvents.eagleCouple;
  if (tier === 'golden') return cfg.earlyBird.freeEvents.goldenCouple;
  return 0;
}

export function priceYear(combo: Combo, year: HouseholdYear, cfg: PricingConfig): YearCost {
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

  const perPersonUsage: [number, number, number, number] = [0, 0, 0, 0];
  const perPersonCourt: [number, number, number, number] = [0, 0, 0, 0];
  const evSplits: Array<{ inside: number; outside: number }> = [];

  for (let i = 0; i < 4; i++) {
    const p = year[i]!;
    const tier = personTiers[i]!;
    const r = cfg.rates[tier];
    const dEv = evDisc(tier);
    const dCr = crDisc(tier);

    const op = splitIndoor(p.openPlay, p.indoorPct);
    const ev = splitIndoor(p.events, p.indoorPct);
    const ct = splitIndoor(p.courtHours, p.indoorPct);
    evSplits.push(ev);

    const effEvOut = Math.max(0, r.evOut - dEv);
    const effEvIn = Math.max(0, r.evIn - dEv);

    let credit = 0;
    if (i < 2 && combo.adults.kind === 'individual') {
      const freeEv = individualFreeEvents(tier, cfg);
      credit = freeEventCredit(ev.outside, ev.inside, effEvOut, effEvIn, freeEv);
    }

    perPersonUsage[i] =
      op.outside * r.opOut +
      op.inside * r.opIn +
      ev.outside * effEvOut +
      ev.inside * effEvIn -
      credit;

    perPersonCourt[i] =
      ct.outside * Math.max(0, r.crOut - dCr) + ct.inside * Math.max(0, r.crIn - dCr);
  }

  // Apply shared Early Bird free events for couple plans across both adults' combined events.
  if (combo.adults.kind === 'couple' && cfg.earlyBird.enabled) {
    const tier = combo.adults.tiers[0];
    const freeEv = coupleFreeEvents(tier, cfg);
    if (freeEv > 0) {
      const r = cfg.rates[tier];
      const ev0 = evSplits[0]!;
      const ev1 = evSplits[1]!;
      const totalCredit = freeEventCredit(
        ev0.outside + ev1.outside,
        ev0.inside + ev1.inside,
        r.evOut,
        r.evIn,
        freeEv,
      );
      // Attribute shared credit proportionally to each adult's event spend (or split evenly).
      const a0EvCost = ev0.outside * r.evOut + ev0.inside * r.evIn;
      const a1EvCost = ev1.outside * r.evOut + ev1.inside * r.evIn;
      const sumEvCost = a0EvCost + a1EvCost;
      if (sumEvCost > 0) {
        const share0 = totalCredit * (a0EvCost / sumEvCost);
        perPersonUsage[0] -= share0;
        perPersonUsage[1] -= totalCredit - share0;
      }
    }
  }

  const court =
    perPersonCourt[0] + perPersonCourt[1] + perPersonCourt[2] + perPersonCourt[3];

  const total =
    combo.fixedCost +
    perPersonUsage[0] +
    perPersonUsage[1] +
    perPersonUsage[2] +
    perPersonUsage[3] +
    court;

  return {
    total,
    fixed: combo.fixedCost,
    perPersonUsage,
    perPersonCourt,
    court,
  };
}
