import { describe, expect, it } from 'vitest';
import {
  activityBreakdown,
  analyze,
  breakEvens,
  canonicalComboKey,
  canonicalComboLabel,
  compareToAllYouCanPlayCap,
  filterSimResult,
  groupAnalysisByHousehold,
  headToHeadBreakEven,
  histogram,
  meanBreakdown,
  percentile,
  sensitivity,
  tierDriversComparison,
} from '../src/analysis.ts';
import { cloneInput, DEFAULT_INPUT, DEFAULT_SETTINGS } from '../src/defaults.ts';
import { clonePricing, DEFAULT_PRICING, enumerateCombos, isSimpleCombo } from '../src/pricing.ts';
import { simulate } from '../src/simulate.ts';
import { defaultState } from '../src/ui/state.ts';

describe('analysis', () => {
  it('computes linear-interpolation percentiles accurately', () => {
    const arr = [10, 20, 30, 40, 50];
    expect(percentile(arr, 0)).toBe(10);
    expect(percentile(arr, 0.5)).toBe(30);
    expect(percentile(arr, 1)).toBe(50);
    expect(percentile(arr, 0.25)).toBe(20);
    expect(percentile(arr, 0.1)).toBeCloseTo(14, 10);
    expect(percentile(arr, 0.9)).toBeCloseTo(46, 10);
  });

  it('win shares sum to 1, regret >= 0, and meanBreakdown matches combo mean', () => {
    const s = { ...DEFAULT_SETTINGS, iterations: 1000 };
    const sim = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    const a = analyze(sim);

    const winSum = a.stats.reduce((acc, st) => acc + st.winShare, 0);
    expect(winSum).toBeCloseTo(1, 10);

    for (const st of a.stats) {
      expect(st.meanRegret).toBeGreaterThanOrEqual(0);
    }

    const recStats = a.stats[0]!;
    const recCombo = sim.combos[recStats.index]!;
    const bd = meanBreakdown(recCombo, DEFAULT_INPUT, s, DEFAULT_PRICING);
    expect(bd.total).toBeCloseTo(recStats.mean, 2);
    expect(
      bd.fixedAdults +
        bd.fixedKids +
        bd.gopb +
        bd.perPersonUsage[0] +
        bd.perPersonUsage[1] +
        bd.perPersonUsage[2] +
        bd.perPersonUsage[3] +
        bd.court,
    ).toBeCloseTo(bd.total, 6);
  });

  it('regret is 0 for a combo that wins 100% of iterations', () => {
    const zeroInput = cloneInput(DEFAULT_INPUT);
    for (const p of zeroInput) {
      p.openPlay = { min: 0, mode: 0, max: 0 };
      p.events = { min: 0, mode: 0, max: 0 };
      p.courtHours = { min: 0, mode: 0, max: 0 };
    }
    const sim = simulate(zeroInput, { ...DEFAULT_SETTINGS, iterations: 200 }, DEFAULT_PRICING);
    const a = analyze(sim);
    expect(a.stats[0]!.winShare).toBe(1);
    expect(a.stats[0]!.meanRegret).toBe(0);
    expect(sim.combos[a.recommendedIndex]!.id).toBe('ind-daily-daily|k1-daily|k2-daily|gopb-80');
  });

  it('collapses symmetric A1/A2 and K1/K2 combos in household view', () => {
    const combos = enumerateCombos(DEFAULT_PRICING);
    const fe = combos.find((c) => c.id === 'ind-freedom-eagle|k1-freedomAddOn|k2-eagleAddOn|gopb-0')!;
    const ef = combos.find((c) => c.id === 'ind-eagle-freedom|k1-eagleAddOn|k2-freedomAddOn|gopb-0')!;
    expect(canonicalComboKey(fe)).toBe(canonicalComboKey(ef));
    expect(canonicalComboLabel(fe)).toBe(
      '1 Freedom Eagle + 1 Eagle · Kids: 1 Freedom add-on + 1 Eagle add-on',
    );
    expect(canonicalComboLabel(ef)).toBe(canonicalComboLabel(fe));

    const s = { ...DEFAULT_SETTINGS, iterations: 500 };
    const sim = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    const a = analyze(sim);
    const hh = groupAnalysisByHousehold(sim, a);

    // Fewer household groups than raw directional combos
    expect(hh.groups.length).toBeLessThan(sim.combos.length);
    const groupWinSum = hh.groups.reduce((acc, g) => acc + g.winShare, 0);
    expect(groupWinSum).toBeCloseTo(1, 10);

    // Every group's winShare equals the sum of its member combos' winShares
    for (const g of hh.groups) {
      const memberSum = g.memberIndices.reduce((acc, idx) => {
        const st = a.stats.find((x) => x.index === idx)!;
        return acc + st.winShare;
      }, 0);
      expect(g.winShare).toBeCloseTo(memberSum, 10);
    }
  });

  it('filterSimResult restricts winners and regret to simple matching plans', () => {
    const s = { ...DEFAULT_SETTINGS, iterations: 400 };
    const fullSim = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    const simpleSim = filterSimResult(fullSim, isSimpleCombo);
    expect(simpleSim.combos).toHaveLength(11);

    const simpleAnalysis = analyze(simpleSim);
    const winSum = simpleAnalysis.stats.reduce((acc, st) => acc + st.winShare, 0);
    expect(winSum).toBeCloseTo(1, 10);
    for (const st of simpleAnalysis.stats) {
      expect(st.meanRegret).toBeGreaterThanOrEqual(0);
    }

    // Simple sensitivity runs cleanly over the simple candidate set
    const recId = simpleSim.combos[simpleAnalysis.recommendedIndex]!.id;
    const sRows = sensitivity(DEFAULT_INPUT, s, DEFAULT_PRICING, recId, 150, {
      simpleOnly: true,
    });
    expect(sRows.length).toBeGreaterThan(0);
  });

  it('computes All-You-Can-Play Cap comparison and detailed activity price drivers (standard & Early Bird)', () => {
    const s = { ...DEFAULT_SETTINGS, iterations: 500 };
    const sim = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    const simpleSim = filterSimResult(sim, isSimpleCombo);
    const simpleAnalysis = analyze(simpleSim);

    const cap = compareToAllYouCanPlayCap(simpleSim, simpleAnalysis.recommendedIndex)!;
    expect(cap).not.toBeNull();
    expect(cap.capCost).toBe(2145);
    expect(cap.capCombo.id).toBe('couple-freedom|k1-freedomAddOn|k2-freedomAddOn|gopb-0');
    expect(cap.gapMean).toBeCloseTo(cap.capCost - cap.recMean, 6);
    expect(cap.probRecExceedsCap).toBeGreaterThanOrEqual(0);
    expect(cap.probRecExceedsCap).toBeLessThanOrEqual(1);

    const recCombo = simpleSim.combos[simpleAnalysis.recommendedIndex]!;
    const bd = activityBreakdown(recCombo, DEFAULT_INPUT, s, DEFAULT_PRICING);
    expect(bd.total).toBeCloseTo(simpleAnalysis.stats[0]!.mean, 2);
    expect(
      bd.fixedTotal +
        bd.openPlayOut +
        bd.openPlayIn +
        bd.eventsOut +
        bd.eventsIn +
        bd.courtOut +
        bd.courtIn,
    ).toBeCloseTo(bd.total, 6);

    const tiers = tierDriversComparison(sim, DEFAULT_INPUT, s, DEFAULT_PRICING);
    expect(tiers.map((t) => t.tier)).toEqual(['daily', 'eagle', 'golden', 'freedom']);
    const freedomTier = tiers.find((t) => t.tier === 'freedom')!;
    expect(freedomTier.breakdown.usageTotal).toBe(0);
    expect(freedomTier.breakdown.total).toBe(2145);

    // Also verify activityBreakdown matches stats.mean when Phase 1 Early Bird is enabled
    const ebCfg = clonePricing(DEFAULT_PRICING);
    ebCfg.earlyBird.enabled = true;
    const ebSim = filterSimResult(simulate(DEFAULT_INPUT, s, ebCfg), isSimpleCombo);
    const ebA = analyze(ebSim);
    const ebRec = ebSim.combos[ebA.recommendedIndex]!;
    const ebBd = activityBreakdown(ebRec, DEFAULT_INPUT, s, ebCfg);
    expect(ebBd.total).toBeCloseTo(ebA.stats[0]!.mean, 1);
  });

  it('histogram counts sum to N', () => {
    const vals = [100, 120, 150, 200, 200, 250, 300, 400, 500];
    const counts = histogram(vals, 10, 100, 500);
    expect(counts).toHaveLength(10);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(vals.length);
  });

  it('computes break-even Eagle -> Golden indoor open play = 100 and Family Eagle -> Family Freedom = $1,230', () => {
    const rows = breakEvens(DEFAULT_PRICING);
    const famEF = rows.find(
      (r) =>
        r.from === 'Family Eagle (Couple + 2× Eagle kids)' &&
        r.to === 'Family Freedom (Couple + 2× Freedom kids)',
    )!;
    expect(famEF.feeGap).toBe(1230);
    expect(famEF.items.find((i) => i.activity.includes('Indoor open play'))!.unitsToBreakEven).toBeCloseTo(
      410,
      10,
    );
    expect(famEF.items.find((i) => i.activity.includes('Indoor court'))!.unitsToBreakEven).toBeCloseTo(
      615,
      10,
    );
    expect(famEF.items.find((i) => i.activity.includes('Indoor club events'))!.unitsToBreakEven).toBeCloseTo(
      246,
      10,
    );

    const indEagleGolden = rows.find(
      (r) => r.from === 'Individual Eagle' && r.to === 'Individual Golden Eagle',
    )!;
    expect(indEagleGolden.feeGap).toBe(300);
    const indoorOp = indEagleGolden.items.find((i) => i.activity.includes('Indoor open play'))!;
    expect(indoorOp.unitsToBreakEven).toBeCloseTo(100, 10);

    const kidGoldenFreedom = rows.find(
      (r) => r.from === 'Kid Golden add-on' && r.to === 'Kid Freedom add-on',
    )!;
    expect(kidGoldenFreedom.feeGap).toBe(50);

    // Head-to-head break-even comparison between Family Eagle and Family Freedom
    const s = { ...DEFAULT_SETTINGS, iterations: 400 };
    const simpleSim = filterSimResult(simulate(DEFAULT_INPUT, s, DEFAULT_PRICING), isSimpleCombo);
    const idxA = simpleSim.combos.findIndex(
      (c) => c.id === 'couple-eagle|k1-eagleAddOn|k2-eagleAddOn|gopb-0',
    );
    const idxB = simpleSim.combos.findIndex(
      (c) => c.id === 'couple-freedom|k1-freedomAddOn|k2-freedomAddOn|gopb-0',
    );
    const h2h = headToHeadBreakEven(simpleSim, idxA, idxB, DEFAULT_PRICING);
    expect(h2h.feeGap).toBe(1230);
    expect(h2h.aWinShare + h2h.bWinShare + h2h.tieShare).toBeCloseTo(1, 10);
    expect(h2h.netGapMean).toBeCloseTo(h2h.meanB - h2h.meanA, 6);
    const opInItem = h2h.items.find((i) => i.activity.includes('Indoor open play'))!;
    expect(opInItem.fullUnitsToBreakEven).toBeCloseTo(410, 6);
    if (h2h.netGapMean > 0) {
      expect(opInItem.extraUnitsFromModeled).toBeCloseTo(h2h.netGapMean / 3, 6);
    }
  });

  it('sensitivity returns sorted swings in both separate and grouped modes', () => {
    const s = { ...DEFAULT_SETTINGS, iterations: 300 };
    const sim = simulate(DEFAULT_INPUT, s, DEFAULT_PRICING);
    const a = analyze(sim);
    const recId = sim.combos[a.recommendedIndex]!.id;
    const rows = sensitivity(DEFAULT_INPUT, s, DEFAULT_PRICING, recId, 200);
    // Kid 1 & Kid 2 courtHours are 0/0/0, so 16 - 2 = 14 uncertain inputs
    expect(rows).toHaveLength(14);
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i - 1]!.swing).toBeGreaterThanOrEqual(rows[i]!.swing);
    }

    // Grouped mode (Adults together + Kids together + Household grouping)
    const def = defaultState();
    const gSim = simulate(def.input, s, def.pricing);
    const gA = analyze(gSim);
    const gHh = groupAnalysisByHousehold(gSim, gA);
    const gRows = sensitivity(def.input, s, def.pricing, gHh.recommendedGroup.key, 200, {
      adultsTogether: true,
      kidsTogether: true,
      groupByHousehold: true,
    });
    // 4 adult params + 3 kid params (kids courtHours = 0/0/0) = 7
    expect(gRows).toHaveLength(7);
    expect(gRows.some((r) => r.label.startsWith('Adults (Both)'))).toBe(true);
    expect(gRows.some((r) => r.label.startsWith('Kids (Both)'))).toBe(true);
  });
});
