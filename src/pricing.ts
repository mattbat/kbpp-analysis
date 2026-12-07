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

export interface UsageRates {
  opOut: number;
  opIn: number;
  crOut: number;
  crIn: number;
  evOut: number;
  evIn: number;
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
    dailyDiscount: number;
    coveredRule: 'allPaidAdults' | 'anyPaidAdult';
  };
  freedomAllowsGoldenAddOn: boolean;
  freedomAllowsFreedomAddOn: boolean;
}

export const DEFAULT_PRICING: PricingConfig = {
  rates: {
    daily: { opOut: 5, opIn: 10, crOut: 10, crIn: 20, evOut: 10, evIn: 15 },
    eagle: { opOut: 0, opIn: 5, crOut: 4, crIn: 8, evOut: 3, evIn: 5 },
    golden: { opOut: 0, opIn: 0, crOut: 4, crIn: 4, evOut: 3, evIn: 3 },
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
    freedomAddOn: 100,
    junior: 300,
  },
  gopb: {
    keep: true,
    familyFee: 80,
    dailyDiscount: 2,
    coveredRule: 'allPaidAdults',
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
  perPersonUsage: [number, number, number, number];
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
    freedomAllowsGoldenAddOn: cfg.freedomAllowsGoldenAddOn,
    freedomAllowsFreedomAddOn: cfg.freedomAllowsFreedomAddOn,
  };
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

export function kidOptionFee(opt: KidOption, cfg: PricingConfig): number {
  switch (opt) {
    case 'daily':
      return 0;
    case 'eagleAddOn':
      return cfg.kidFee.eagleAddOn;
    case 'goldenAddOn':
      return cfg.kidFee.goldenAddOn;
    case 'freedomAddOn':
      return cfg.kidFee.freedomAddOn;
    case 'junior':
      return cfg.kidFee.junior;
  }
}

export function adultSetupFee(adults: AdultSetup, cfg: PricingConfig): number {
  const [t1, t2] = adults.tiers;
  if (adults.kind === 'couple') {
    return cfg.coupleFee[t1 as PaidTier];
  }
  return cfg.individualFee[t1] + cfg.individualFee[t2];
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

export function bookerTierFor(adults: AdultSetup): Tier {
  const [a1, a2] = adults.tiers;
  return TIER_RANK[a1] >= TIER_RANK[a2] ? a1 : a2;
}

export function priceYear(combo: Combo, year: HouseholdYear, cfg: PricingConfig): YearCost {
  const bookerTier = bookerTierFor(combo.adults);
  const disc = (tier: Tier): number =>
    tier === 'daily' && combo.gopbMember ? cfg.gopb.dailyDiscount : 0;

  const personTiers: [Tier, Tier, Tier, Tier] = [
    combo.adults.tiers[0],
    combo.adults.tiers[1],
    KID_RATE_TIER[combo.kids[0]],
    KID_RATE_TIER[combo.kids[1]],
  ];

  const perPersonUsage: [number, number, number, number] = [0, 0, 0, 0];
  let hOut = 0;
  let hIn = 0;

  for (let i = 0; i < 4; i++) {
    const p = year[i]!;
    const tier = personTiers[i]!;
    const r = cfg.rates[tier];
    const d = disc(tier);

    const op = splitIndoor(p.openPlay, p.indoorPct);
    const ev = splitIndoor(p.events, p.indoorPct);
    const ct = splitIndoor(p.courtHours, p.indoorPct);

    hOut += ct.outside;
    hIn += ct.inside;

    perPersonUsage[i] =
      op.outside * r.opOut +
      op.inside * r.opIn +
      ev.outside * Math.max(0, r.evOut - d) +
      ev.inside * Math.max(0, r.evIn - d);
  }

  const rb = cfg.rates[bookerTier];
  const db = disc(bookerTier);
  const court =
    hOut * Math.max(0, rb.crOut - db) + hIn * Math.max(0, rb.crIn - db);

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
    court,
  };
}
