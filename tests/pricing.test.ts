import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  clonePricing,
  DEFAULT_PRICING,
  eligibleKidOptions,
  enumerateAdultSetups,
  enumerateCombos,
  isSimpleCombo,
  priceYear,
  splitIndoor,
  type HouseholdYear,
} from '../src/pricing.ts';

const WORKED_YEAR: HouseholdYear = [
  { openPlay: 100, events: 10, courtHours: 20, indoorPct: 50 },
  { openPlay: 80, events: 10, courtHours: 0, indoorPct: 50 },
  { openPlay: 20, events: 0, courtHours: 0, indoorPct: 50 },
  { openPlay: 20, events: 0, courtHours: 0, indoorPct: 50 },
];

describe('pricing', () => {
  it('enumerates exactly 16 adult setups', () => {
    const setups = enumerateAdultSetups();
    expect(setups).toHaveLength(16);
    expect(setups.slice(0, 3).map((s) => s.kind)).toEqual(['couple', 'couple', 'couple']);
  });

  it('enumerates exact expected combo counts across GOPB modes', () => {
    expect(enumerateCombos(DEFAULT_PRICING)).toHaveLength(286);

    const dropAllPaid = clonePricing(DEFAULT_PRICING);
    dropAllPaid.gopb.keep = false;
    dropAllPaid.gopb.coveredRule = 'allPaidAdults';
    expect(enumerateCombos(dropAllPaid)).toHaveLength(390);

    const dropAnyPaid = clonePricing(DEFAULT_PRICING);
    dropAnyPaid.gopb.keep = false;
    dropAnyPaid.gopb.coveredRule = 'anyPaidAdult';
    expect(enumerateCombos(dropAnyPaid)).toHaveLength(290);
  });

  it('identifies matching simple-view plans and applies couple discount only when both adults match', () => {
    const combos = enumerateCombos(DEFAULT_PRICING);
    const simple = combos.filter(isSimpleCombo);
    // 2 (daily) + 3 (couple eagle) + 4 (couple golden) + 5 (couple freedom) = 14
    expect(simple).toHaveLength(14);
    expect(simple.some((c) => c.adults.kind === 'couple' && c.adults.tiers[0] === 'golden')).toBe(
      true,
    );
    expect(simple.some((c) => c.adults.kind === 'couple' && c.adults.tiers[0] === 'freedom')).toBe(
      true,
    );
    expect(
      simple.some(
        (c) =>
          c.adults.kind === 'couple' &&
          c.adults.tiers[0] === 'freedom' &&
          c.kids[0] === 'freedomAddOn',
      ),
    ).toBe(true);

    // Couple Freedom ($1,845) uses couple discount vs 2×$960 ($1,920)
    const cplFreedom = simple.find(
      (c) => c.id === 'couple-freedom|k1-daily|k2-daily|gopb-0',
    )!;
    expect(cplFreedom.fixedCost).toBe(1845);

    // Mixed Freedom + Golden uses individual fees ($960 + $720 = $1,680), NO couple discount
    const mixedFG = combos.find(
      (c) => c.id === 'ind-freedom-golden|k1-daily|k2-daily|gopb-0',
    )!;
    expect(isSimpleCombo(mixedFG)).toBe(false);
    expect(mixedFG.fixedCost).toBe(960 + 720);

    // With keep = false, daily has 2 GOPB variants × 2 matching kid pairs → 16 simple plans
    const noKeep = clonePricing(DEFAULT_PRICING);
    noKeep.gopb.keep = false;
    expect(enumerateCombos(noKeep).filter(isSimpleCombo)).toHaveLength(16);
  });

  it('enforces kid add-on eligibility rules', () => {
    expect(
      eligibleKidOptions({ kind: 'individual', tiers: ['daily', 'daily'] }, DEFAULT_PRICING),
    ).toEqual(['daily', 'junior']);

    expect(
      eligibleKidOptions({ kind: 'couple', tiers: ['eagle', 'eagle'] }, DEFAULT_PRICING),
    ).toEqual(['daily', 'eagleAddOn', 'junior']);

    expect(
      eligibleKidOptions({ kind: 'couple', tiers: ['golden', 'golden'] }, DEFAULT_PRICING),
    ).toEqual(['daily', 'eagleAddOn', 'goldenAddOn', 'junior']);

    expect(
      eligibleKidOptions({ kind: 'couple', tiers: ['freedom', 'freedom'] }, DEFAULT_PRICING),
    ).toEqual(['daily', 'eagleAddOn', 'freedomAddOn', 'goldenAddOn', 'junior']);

    const noFreedomGolden = clonePricing(DEFAULT_PRICING);
    noFreedomGolden.freedomAllowsGoldenAddOn = false;
    expect(
      eligibleKidOptions({ kind: 'couple', tiers: ['freedom', 'freedom'] }, noFreedomGolden),
    ).toEqual(['daily', 'eagleAddOn', 'freedomAddOn', 'junior']);

    const noFreedomOwn = clonePricing(DEFAULT_PRICING);
    noFreedomOwn.freedomAllowsFreedomAddOn = false;
    expect(
      eligibleKidOptions({ kind: 'couple', tiers: ['freedom', 'freedom'] }, noFreedomOwn),
    ).toEqual(['daily', 'eagleAddOn', 'goldenAddOn', 'junior']);
  });

  it('splits indoor/outdoor counts with rounding and conservation', () => {
    expect(splitIndoor(10, 50)).toEqual({ inside: 5, outside: 5 });
    expect(splitIndoor(5, 50)).toEqual({ inside: 3, outside: 2 });
    expect(splitIndoor(7, 33)).toEqual({ inside: 2, outside: 5 });
    expect(splitIndoor(0, 80)).toEqual({ inside: 0, outside: 0 });
  });

  it('matches the hand-verified worked example in §3.3', () => {
    const combos = enumerateCombos(DEFAULT_PRICING);
    const byId = (id: string) => {
      const c = combos.find((x) => x.id === id);
      if (!c) throw new Error(`Missing combo ${id}`);
      return c;
    };

    expect(
      priceYear(byId('couple-eagle|k1-eagleAddOn|k2-eagleAddOn|gopb-0'), WORKED_YEAR, DEFAULT_PRICING)
        .total,
    ).toBe(1665);

    expect(
      priceYear(byId('couple-golden|k1-goldenAddOn|k2-goldenAddOn|gopb-0'), WORKED_YEAR, DEFAULT_PRICING)
        .total,
    ).toBe(1730);

    expect(
      priceYear(byId('couple-golden|k1-eagleAddOn|k2-eagleAddOn|gopb-0'), WORKED_YEAR, DEFAULT_PRICING)
        .total,
    ).toBe(1730);

    expect(
      priceYear(
        byId('couple-freedom|k1-goldenAddOn|k2-goldenAddOn|gopb-0'),
        WORKED_YEAR,
        DEFAULT_PRICING,
      ).total,
    ).toBe(2045);

    expect(
      priceYear(
        byId('ind-golden-eagle|k1-goldenAddOn|k2-goldenAddOn|gopb-0'),
        WORKED_YEAR,
        DEFAULT_PRICING,
      ).total,
    ).toBe(1690);

    expect(
      priceYear(
        byId('ind-golden-daily|k1-eagleAddOn|k2-eagleAddOn|gopb-80'),
        WORKED_YEAR,
        DEFAULT_PRICING,
      ).total,
    ).toBe(1815);

    expect(
      priceYear(byId('ind-daily-daily|k1-daily|k2-daily|gopb-80'), WORKED_YEAR, DEFAULT_PRICING)
        .total,
    ).toBe(2200);

    // Cheapest of all 223 combos is Couple Eagle + eagleAddOn ×2 at $1665
    let bestCombo = combos[0]!;
    let bestTotal = Infinity;
    for (const c of combos) {
      const t = priceYear(c, WORKED_YEAR, DEFAULT_PRICING).total;
      if (t < bestTotal || (t === bestTotal && c.fixedCost < bestCombo.fixedCost)) {
        bestTotal = t;
        bestCombo = c;
      }
    }
    expect(bestCombo.id).toBe('couple-eagle|k1-eagleAddOn|k2-eagleAddOn|gopb-0');
    expect(bestTotal).toBe(1665);

    // Switching coveredRule to anyPaidAdult drops (golden, daily) + eagleAddOn ×2 by $80 to $1735
    const anyPaidCfg = clonePricing(DEFAULT_PRICING);
    anyPaidCfg.gopb.coveredRule = 'anyPaidAdult';
    const anyPaidCombo = enumerateCombos(anyPaidCfg).find(
      (c) => c.id === 'ind-golden-daily|k1-eagleAddOn|k2-eagleAddOn|gopb-0',
    )!;
    expect(priceYear(anyPaidCombo, WORKED_YEAR, anyPaidCfg).total).toBe(1735);
  });

  it('prices all household court hours at the top-tier adult rate', () => {
    const combos = enumerateCombos(DEFAULT_PRICING);
    const freedomDaily = combos.find(
      (c) => c.id === 'ind-freedom-daily|k1-daily|k2-daily|gopb-80',
    )!;
    const year: HouseholdYear = [
      { openPlay: 0, events: 0, courtHours: 5, indoorPct: 100 },
      { openPlay: 0, events: 0, courtHours: 10, indoorPct: 100 },
      { openPlay: 0, events: 0, courtHours: 3, indoorPct: 0 },
      { openPlay: 0, events: 0, courtHours: 2, indoorPct: 50 },
    ];
    const yc = priceYear(freedomDaily, year, DEFAULT_PRICING);
    expect(yc.court).toBe(0);
    expect(yc.total).toBe(freedomDaily.fixedCost);
  });

  it('applies GOPB rules and Daily discount to events and courts but never open play', () => {
    const cfg = clonePricing(DEFAULT_PRICING);
    cfg.gopb.keep = false;
    const combos = enumerateCombos(cfg);

    const withGopb = combos.find((c) => c.id === 'ind-daily-daily|k1-daily|k2-daily|gopb-80')!;
    const noGopb = combos.find((c) => c.id === 'ind-daily-daily|k1-daily|k2-daily|gopb-0-none')!;
    expect(withGopb).toBeDefined();
    expect(noGopb).toBeDefined();

    // Open play only: GOPB gives no discount
    const opOnly: HouseholdYear = [
      { openPlay: 10, events: 0, courtHours: 0, indoorPct: 50 },
      { openPlay: 0, events: 0, courtHours: 0, indoorPct: 50 },
      { openPlay: 0, events: 0, courtHours: 0, indoorPct: 50 },
      { openPlay: 0, events: 0, courtHours: 0, indoorPct: 50 },
    ];
    expect(priceYear(withGopb, opOnly, cfg).perPersonUsage[0]).toBe(
      priceYear(noGopb, opOnly, cfg).perPersonUsage[0],
    );

    // Events + court: GOPB gives $2 off each
    const evCt: HouseholdYear = [
      { openPlay: 0, events: 4, courtHours: 6, indoorPct: 50 },
      { openPlay: 0, events: 0, courtHours: 0, indoorPct: 50 },
      { openPlay: 0, events: 0, courtHours: 0, indoorPct: 50 },
      { openPlay: 0, events: 0, courtHours: 0, indoorPct: 50 },
    ];
    const cWith = priceYear(withGopb, evCt, cfg);
    const cWithout = priceYear(noGopb, evCt, cfg);
    expect(cWithout.perPersonUsage[0] - cWith.perPersonUsage[0]).toBe(8);
    expect(cWithout.court - cWith.court).toBe(12);
  });

  describe('property tests (fast-check)', () => {
    const combos = enumerateCombos(DEFAULT_PRICING);

    const personYearArb = fc.record({
      openPlay: fc.integer({ min: 0, max: 300 }),
      events: fc.integer({ min: 0, max: 100 }),
      courtHours: fc.integer({ min: 0, max: 200 }),
      indoorPct: fc.integer({ min: 0, max: 100 }),
    });

    const householdYearArb = fc.tuple(personYearArb, personYearArb, personYearArb, personYearArb);

    it('total cost is always non-negative and min cost <= every combo cost', () => {
      fc.assert(
        fc.property(householdYearArb, (year) => {
          const totals = combos.map((c) => priceYear(c, year, DEFAULT_PRICING).total);
          const min = Math.min(...totals);
          for (const t of totals) {
            expect(t).toBeGreaterThanOrEqual(0);
            expect(min).toBeLessThanOrEqual(t);
          }
        }),
        { numRuns: 50 },
      );
    });

    it('increasing any count never decreases any combo cost', () => {
      fc.assert(
        fc.property(
          householdYearArb,
          fc.integer({ min: 0, max: 3 }),
          fc.constantFrom<'openPlay' | 'events' | 'courtHours'>('openPlay', 'events', 'courtHours'),
          fc.integer({ min: 1, max: 20 }),
          (year, personIdx, field, delta) => {
            const bumped: HouseholdYear = [
              { ...year[0] },
              { ...year[1] },
              { ...year[2] },
              { ...year[3] },
            ];
            bumped[personIdx]![field] += delta;

            for (const c of combos) {
              const before = priceYear(c, year, DEFAULT_PRICING).total;
              const after = priceYear(c, bumped, DEFAULT_PRICING).total;
              expect(after).toBeGreaterThanOrEqual(before);
            }
          },
        ),
        { numRuns: 40 },
      );
    });

    it('Couple Freedom + Freedom kid add-ons is a true all-you-can-play cap for ANY adult & kid usage', () => {
      const capCombo = combos.find(
        (c) => c.id === 'couple-freedom|k1-freedomAddOn|k2-freedomAddOn|gopb-0',
      )!;
      expect(capCombo.fixedCost).toBe(2045);
      fc.assert(
        fc.property(householdYearArb, (year) => {
          const yc = priceYear(capCombo, year, DEFAULT_PRICING);
          expect(yc.total).toBe(2045);
          expect(yc.court).toBe(0);
          expect(yc.perPersonUsage).toEqual([0, 0, 0, 0]);
        }),
        { numRuns: 50 },
      );
    });
  });
});
