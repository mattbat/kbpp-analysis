import {
  activityBreakdown,
  analyze,
  breakEvens,
  canonicalComboLabel,
  compareToAllYouCanPlayCap,
  filterSimResult,
  groupAnalysisByHousehold,
  headToHeadBreakEven,
  meanBreakdown,
  sensitivity,
  tierDriversComparison,
  type Analysis,
  type BreakEvenRow,
  type CapComparison,
  type DetailedBreakdown,
  type HeadToHeadComparison,
  type HouseholdAnalysis,
  type PersonBreakdown,
  type SensitivityRow,
  type TierDriverSummary,
} from '../analysis.ts';
import { pertParams } from '../pert.ts';
import { isSimpleCombo, TIERS, type PricingConfig, type Tier } from '../pricing.ts';
import { correlationMatrix } from '../random.ts';
import { PARAMS, type HouseholdInput, type SimResult, type SimSettings } from '../simulate.ts';
import {
  renderDriversChart,
  renderHistogramChart,
  renderTornadoChart,
  renderWinShareChart,
  type ChartPlanRow,
} from './charts.ts';
import { escapeHtml, fmtMoney, fmtNum, fmtPct } from './format.ts';
import type { InputMode, ViewMode } from './state.ts';

const TIER_NAMES: Record<Tier, string> = {
  daily: 'Daily',
  eagle: 'Eagle',
  golden: 'Golden Eagle',
  freedom: 'Freedom Eagle',
};

const PARAM_NAMES = {
  openPlay: 'Open play',
  events: 'Club events',
  courtHours: 'Court hrs',
  indoorPct: '% Indoor',
} as const;

let tornadoTimer: number | null = null;

export function cancelPendingResults(): void {
  if (tornadoTimer !== null) {
    window.clearTimeout(tornadoTimer);
    tornadoTimer = null;
  }
}

interface DisplayRow {
  keyOrId: string;
  label: string;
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

function buildDisplayRows(
  activeSim: SimResult,
  activeAnalysis: Analysis,
  household: HouseholdAnalysis,
  viewMode: ViewMode,
): {
  rows: DisplayRow[];
  recommended: DisplayRow;
  lowestMean: DisplayRow;
  lowestRegret: DisplayRow;
} {
  if (viewMode === 'household') {
    const rows: DisplayRow[] = household.groups.map((g) => ({
      keyOrId: g.key,
      label: g.label,
      repIndex: g.repIndex,
      fixedCost: g.fixedCost,
      winShare: g.winShare,
      winSE: g.winSE,
      mean: g.mean,
      median: g.median,
      p10: g.p10,
      p90: g.p90,
      meanRegret: g.meanRegret,
    }));
    const recommended = rows[0]!;
    const lowestMean = rows.find((r) => r.keyOrId === household.lowestMeanGroup.key) ?? recommended;
    const lowestRegret = rows.find((r) => r.keyOrId === household.lowestRegretGroup.key) ?? recommended;
    return { rows, recommended, lowestMean, lowestRegret };
  }

  const rows: DisplayRow[] = activeAnalysis.stats.map((st) => {
    const combo = activeSim.combos[st.index]!;
    return {
      keyOrId: combo.id,
      label: combo.label,
      repIndex: st.index,
      fixedCost: combo.fixedCost,
      winShare: st.winShare,
      winSE: st.winSE,
      mean: st.mean,
      median: st.median,
      p10: st.p10,
      p90: st.p90,
      meanRegret: st.meanRegret,
    };
  });
  const recommended = rows[0]!;
  const lowestMean = rows.find((r) => r.repIndex === activeAnalysis.lowestMeanIndex) ?? recommended;
  const lowestRegret = rows.find((r) => r.repIndex === activeAnalysis.lowestRegretIndex) ?? recommended;
  return { rows, recommended, lowestMean, lowestRegret };
}

function renderViewToggle(
  viewMode: ViewMode,
  simpleCount: number,
  totalGroups: number,
  totalCombos: number,
): string {
  const desc =
    viewMode === 'simple'
      ? `Same plan for both adults (couple rate applies) & same option for both kids (${simpleCount} plans — Daily, Couple Eagle, Couple Golden Eagle, Couple Freedom Eagle)`
      : viewMode === 'household'
        ? `Allows mixed plans per person (couple discount only when both adults match), grouping symmetric pairs (${totalGroups} options)`
        : `Allows mixed plans per person, showing every Adult 1 / Adult 2 & Kid 1 / Kid 2 orientation (${totalCombos} combos)`;

  return `
    <div class="view-toggle-bar" data-testid="view-mode-bar">
      <div class="view-toggle-copy">
        <strong>Plan options view</strong>
        <span>${desc}</span>
      </div>
      <div class="segmented-control" role="group" aria-label="Plan options view mode">
        <button
          type="button"
          class="seg-btn${viewMode === 'simple' ? ' active' : ''}"
          data-testid="btn-view-simple"
          aria-pressed="${viewMode === 'simple'}"
        >Simple (same plan)</button>
        <button
          type="button"
          class="seg-btn${viewMode === 'household' ? ' active' : ''}"
          data-testid="btn-view-household"
          aria-pressed="${viewMode === 'household'}"
        >Mixed (household)</button>
        <button
          type="button"
          class="seg-btn${viewMode === 'detailed' ? ' active' : ''}"
          data-testid="btn-view-detailed"
          aria-pressed="${viewMode === 'detailed'}"
        >Mixed (A1 / A2)</button>
      </div>
    </div>
  `;
}

function renderRecommendationCard(
  activeSim: SimResult,
  input: HouseholdInput,
  inputMode: InputMode,
  viewMode: ViewMode,
  recommended: DisplayRow,
  lowestMean: DisplayRow,
  lowestRegret: DisplayRow,
  optimalMean: number,
): string {
  const repCombo = activeSim.combos[recommended.repIndex]!;
  const [a1Tier, a2Tier] = repCombo.adults.tiers;
  const assignHint =
    viewMode === 'household' &&
    !inputMode.adultsTogether &&
    a1Tier !== a2Tier
      ? `<p class="rec-assign-hint">Best assignment: <strong>${escapeHtml(input[0].name)}</strong> on ${TIER_NAMES[a1Tier]}, <strong>${escapeHtml(input[1].name)}</strong> on ${TIER_NAMES[a2Tier]}.</p>`
      : '';

  const altNotes: string[] = [];
  if (lowestMean.keyOrId !== recommended.keyOrId) {
    altNotes.push(
      `<strong>Lowest expected cost:</strong> ${escapeHtml(lowestMean.label)} (mean ${fmtMoney(lowestMean.mean)}, avg regret ${fmtMoney(lowestMean.meanRegret)}).`,
    );
  }
  if (
    lowestRegret.keyOrId !== recommended.keyOrId &&
    lowestRegret.keyOrId !== lowestMean.keyOrId
  ) {
    altNotes.push(
      `<strong>Lowest expected regret:</strong> ${escapeHtml(lowestRegret.label)} (mean ${fmtMoney(lowestRegret.mean)}, avg regret ${fmtMoney(lowestRegret.meanRegret)}).`,
    );
  }

  return `
    <section class="panel rec-card" data-testid="rec-card">
      <div class="rec-eyebrow">${viewMode === 'simple' ? 'Most Often Cheapest (Matching Plans)' : 'Most Often Cheapest'}</div>
      <h2 class="rec-title">${escapeHtml(recommended.label)}</h2>
      ${assignHint}
      <p style="margin: 0 0 0.35rem; font-size: 0.92rem;">
        Cheapest in <strong>${fmtPct(recommended.winShare)}</strong> of ${activeSim.iterations.toLocaleString('en-US')} simulated years
        <span style="color: var(--muted);">(±${fmtPct(recommended.winSE)} SE)</span>
      </p>
      <div class="rec-metrics">
        <div class="metric-box">
          <div class="metric-label">Expected annual cost</div>
          <div class="metric-value">${fmtMoney(recommended.mean)}</div>
          <div class="metric-sub">Fixed: ${fmtMoney(recommended.fixedCost)}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">Typical range (P10–P90)</div>
          <div class="metric-value">${fmtMoney(recommended.p10)}–${fmtMoney(recommended.p90)}</div>
          <div class="metric-sub">Median: ${fmtMoney(recommended.median)}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">Expected regret</div>
          <div class="metric-value">${fmtMoney(recommended.meanRegret)}</div>
          <div class="metric-sub">Optimal mean: ${fmtMoney(optimalMean)}</div>
        </div>
      </div>
      ${
        altNotes.length > 0
          ? `<div class="rec-alt-note">${altNotes.join('<br />')}</div>`
          : ''
      }
    </section>
  `;
}

function renderCapComparisonCard(
  cap: CapComparison | null,
  recommendedLabel: string,
  cfg: PricingConfig,
): string {
  if (!cap) return '';

  const fillPct = Math.min(100, Math.max(0, cap.pctOfCap * 100));
  const p90Pos = Math.min(100, Math.max(0, cap.p90PctOfCap * 100));
  const isClose = !cap.isRecTheCap && (cap.gapMean <= 225 || cap.probRecExceedsCap >= 0.2);

  let headlineHtml: string;
  if (cap.isRecTheCap) {
    headlineHtml = `<strong>You're already at the All-You-Can-Play Cap (${fmtMoney(cap.capCost)}/yr).</strong> Both adults and both kids have unlimited open play, court reservations, and regular club events with $0 usage fees.`;
  } else if (cap.gapMean <= 0) {
    headlineHtml = `<strong>Your recommended plan actually averages ${fmtMoney(-cap.gapMean)}/yr MORE than the ${fmtMoney(cap.capCost)} cap!</strong> Upgrading to ${escapeHtml(cap.capCombo.label)} lowers expected cost and removes all usage fees.`;
  } else if (isClose) {
    headlineHtml = `<strong>Close to the cap:</strong> You're only <strong>${fmtMoney(cap.gapMean)}/yr (${fmtMoney(cap.gapMonthly)}/mo)</strong> below the all-you-can-play cap — and in <strong>${fmtPct(cap.probRecExceedsCap)}</strong> of simulated years, ${escapeHtml(recommendedLabel)} ends up costing more than the cap.`;
  } else {
    headlineHtml = `Your recommended plan averages <strong>${fmtMoney(cap.gapMean)}/yr (${fmtMoney(cap.gapMonthly)}/mo)</strong> below the ${fmtMoney(cap.capCost)} all-you-can-play cap, exceeding the cap in <strong>${fmtPct(cap.probRecExceedsCap)}</strong> of simulated years.`;
  }

  const overNote =
    !cap.isRecTheCap && cap.probRecExceedsCap > 0
      ? `In the ${fmtPct(cap.probRecExceedsCap)} of heavy-play years where your recommended plan crosses the cap, it averages ${fmtMoney(cap.meanOverCapWhenExceeded)} over the cap (P90 = ${fmtMoney(cap.recP90)}).`
      : '';

  const assumptionNote = cfg.freedomAllowsFreedomAddOn
    ? `Assumes Freedom Eagle kid add-ons at ${fmtMoney(cfg.kidFee.freedomAddOn)}/kid ($0 usage, editable in Advanced pricing)${cfg.earlyBird.enabled ? `, annualized for Phase 1 Early Bird (${12 + cfg.earlyBird.bonusMonths} months for the price of 12)` : ''}.`
    : `Freedom kid add-ons are disabled in Advanced pricing; cap uses Golden kid add-ons.`;

  return `
    <section class="panel cap-card${isClose ? ' cap-close' : ''}" data-testid="cap-card">
      <div class="cap-header">
        <div>
          <div class="cap-eyebrow">All-You-Can-Play Cap</div>
          <h2 style="margin: 0;">${escapeHtml(cap.capCombo.label)} — ${fmtMoney(cap.capCost)}/yr flat</h2>
        </div>
        ${isClose ? `<span class="cap-badge">Close to cap</span>` : ''}
      </div>
      <p class="cap-headline">${headlineHtml}</p>

      <div class="cap-meter-wrap" aria-label="Recommended cost as percentage of all-you-can-play cap">
        <div class="cap-meter-labels">
          <span>Recommended mean: <strong>${fmtMoney(cap.recMean)}</strong> (${fmtPct(cap.pctOfCap)} of cap)</span>
          <span>Cap: <strong>${fmtMoney(cap.capCost)}</strong></span>
        </div>
        <div class="cap-meter-track">
          <div class="cap-meter-fill" style="width: ${fillPct.toFixed(1)}%;"></div>
          ${
            !cap.isRecTheCap
              ? `<div class="cap-meter-p90" style="left: ${p90Pos.toFixed(1)}%;" title="P90 heavy-play year: ${fmtMoney(cap.recP90)}"></div>`
              : ''
          }
        </div>
        ${
          !cap.isRecTheCap
            ? `<div class="cap-meter-legend"><span>Bar = expected cost</span><span>Vertical marker = P90 heavy-play year (${fmtMoney(cap.recP90)})</span></div>`
            : ''
        }
      </div>

      ${overNote ? `<p class="section-desc" style="margin: 0.55rem 0 0;">${escapeHtml(overNote)}</p>` : ''}
      <p class="section-desc" style="margin: 0.35rem 0 0;">${escapeHtml(assumptionNote)}</p>
    </section>
  `;
}

function renderPriceDriversSection(
  recommendedLabel: string,
  recDetailed: DetailedBreakdown,
  tiers: TierDriverSummary[],
): string {
  // If recommended plan has $0 variable cost (e.g. Freedom Cap), analyze Couple Golden Eagle as the reference for what drove the upgrade.
  const goldenTier = tiers.find((t) => t.tier === 'golden');
  const inspectBreakdown =
    recDetailed.usageTotal > 0.01 ? recDetailed : (goldenTier?.breakdown ?? recDetailed);
  const inspectName =
    recDetailed.usageTotal > 0.01
      ? recommendedLabel
      : (goldenTier?.combo.label ?? recommendedLabel);

  const buckets = [
    { label: 'Indoor open play', amount: inspectBreakdown.openPlayIn, category: 'Open play' },
    { label: 'Outdoor open play', amount: inspectBreakdown.openPlayOut, category: 'Open play' },
    { label: 'Indoor court hours', amount: inspectBreakdown.courtIn, category: 'Court hours' },
    { label: 'Outdoor court hours', amount: inspectBreakdown.courtOut, category: 'Court hours' },
    { label: 'Indoor club events', amount: inspectBreakdown.eventsIn, category: 'Club events' },
    { label: 'Outdoor club events', amount: inspectBreakdown.eventsOut, category: 'Club events' },
  ].sort((a, b) => b.amount - a.amount);

  const groupedTotals = [
    {
      name: 'Open play (in + out)',
      amount: inspectBreakdown.openPlayIn + inspectBreakdown.openPlayOut,
    },
    {
      name: 'Court hours (in + out)',
      amount: inspectBreakdown.courtIn + inspectBreakdown.courtOut,
    },
    {
      name: 'Club events (in + out)',
      amount: inspectBreakdown.eventsIn + inspectBreakdown.eventsOut,
    },
  ].sort((a, b) => b.amount - a.amount);

  const topCat = groupedTotals[0]!;
  const secondCat = groupedTotals[1]!;
  const topBucket = buckets[0]!;

  let driverSummary: string;
  if (inspectBreakdown.usageTotal <= 0.01) {
    driverSummary = `All variable usage costs are $0 under this setup — total cost is 100% fixed membership fees (${fmtMoney(inspectBreakdown.fixedTotal)}/yr).`;
  } else {
    const topCatPct = fmtPct(topCat.amount / inspectBreakdown.usageTotal);
    const secondCatPct = fmtPct(secondCat.amount / inspectBreakdown.usageTotal);
    const prefix =
      recDetailed.usageTotal <= 0.01
        ? `Your recommended plan has $0 variable usage fees. Comparing against <strong>${escapeHtml(inspectName)}</strong> (the tier below Freedom), `
        : `On <strong>${escapeHtml(inspectName)}</strong>, `;
    driverSummary =
      `${prefix}variable per-use fees average <strong>${fmtMoney(inspectBreakdown.usageTotal)}/yr</strong> (${fmtPct(inspectBreakdown.usageTotal / inspectBreakdown.total)} of total cost). ` +
      `Your #1 variable cost driver is <strong>${escapeHtml(topCat.name)}</strong> at <strong>${fmtMoney(topCat.amount)}/yr</strong> (${topCatPct} of variable fees; largest single bucket: ${escapeHtml(topBucket.label)} at ${fmtMoney(topBucket.amount)}), ` +
      `followed by <strong>${escapeHtml(secondCat.name)}</strong> at <strong>${fmtMoney(secondCat.amount)}/yr</strong> (${secondCatPct}).`;
  }

  const rowsHtml = buckets
    .filter((b) => b.amount > 0.01)
    .map((b, idx) => {
      const varShare = inspectBreakdown.usageTotal > 0 ? b.amount / inspectBreakdown.usageTotal : 0;
      const totShare = inspectBreakdown.total > 0 ? b.amount / inspectBreakdown.total : 0;
      return `
        <tr${idx === 0 ? ' class="rec-row"' : ''}>
          <td>${escapeHtml(b.label)}</td>
          <td${idx === 0 ? ' class="best-cell"' : ''}>${fmtMoney(b.amount)}</td>
          <td>${fmtPct(varShare)}</td>
          <td>${fmtPct(totShare)}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <section class="panel" data-testid="price-drivers">
      <h2>What's driving your cost?</h2>
      <p class="driver-headline">${driverSummary}</p>

      <p class="section-desc" style="margin-bottom: 0.45rem;">
        Mean annual cost by component across the 4 matching household tiers (hover or tap bars for exact dollars):
      </p>
      <div class="chart-box" style="height: 230px;">
        <canvas data-testid="chart-drivers" aria-label="Price drivers by tier chart"></canvas>
      </div>

      ${
        rowsHtml
          ? `
        <div class="table-wrap" style="margin-top: 0.85rem;">
          <table class="data-table" data-testid="tbl-drivers">
            <thead>
              <tr>
                <th>Variable driver (${escapeHtml(inspectName.split(' · ')[0] ?? 'Plan')})</th>
                <th>Mean $/yr</th>
                <th>% of variable</th>
                <th>% of total</th>
              </tr>
            </thead>
            <tbody>
              ${rowsHtml}
              <tr class="total-row">
                <td>Total variable usage fees</td>
                <td>${fmtMoney(inspectBreakdown.usageTotal)}</td>
                <td>100.0%</td>
                <td>${fmtPct(inspectBreakdown.total > 0 ? inspectBreakdown.usageTotal / inspectBreakdown.total : 0)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      `
          : ''
      }
    </section>
  `;
}

function renderComparisonTable(rows: DisplayRow[], viewMode: ViewMode): string {
  // In Simple mode show ALL matching plans (13–15) so Couple Golden Eagle & Couple Freedom Eagle are always visible.
  const shown = viewMode === 'simple' ? rows : rows.slice(0, 10);

  const minFixed = Math.min(...shown.map((s) => s.fixedCost));
  const maxWin = Math.max(...shown.map((s) => s.winShare));
  const minMean = Math.min(...shown.map((s) => s.mean));
  const minMedian = Math.min(...shown.map((s) => s.median));
  const minP10 = Math.min(...shown.map((s) => s.p10));
  const minP90 = Math.min(...shown.map((s) => s.p90));
  const minRegret = Math.min(...shown.map((s) => s.meanRegret));

  const rowsHtml = shown
    .map((st, idx) => {
      const cls = (cond: boolean) => (cond ? ' class="best-cell"' : '');
      return `
        <tr${idx === 0 ? ' class="rec-row"' : ''}>
          <td>${escapeHtml(st.label)}</td>
          <td${cls(st.fixedCost === minFixed)}>${fmtMoney(st.fixedCost)}</td>
          <td${cls(st.winShare === maxWin)}>${fmtPct(st.winShare)}</td>
          <td${cls(st.mean === minMean)}>${fmtMoney(st.mean)}</td>
          <td${cls(st.median === minMedian)}>${fmtMoney(st.median)}</td>
          <td${cls(st.p10 === minP10)}>${fmtMoney(st.p10)}</td>
          <td${cls(st.p90 === minP90)}>${fmtMoney(st.p90)}</td>
          <td${cls(st.meanRegret === minRegret)}>${fmtMoney(st.meanRegret)}</td>
        </tr>
      `;
    })
    .join('');

  const heading =
    viewMode === 'simple'
      ? `All ${shown.length} matching household plans`
      : viewMode === 'household'
        ? 'Top 10 mixed household plans'
        : 'Top 10 per-person combinations';

  return `
    <section class="panel">
      <h2>${heading}</h2>
      <p class="section-desc">Sorted by how often each option is cheapest. Highlighted cells mark the best value in each column.</p>
      <div class="table-wrap">
        <table class="data-table" data-testid="tbl-compare">
          <thead>
            <tr>
              <th>Plan</th>
              <th>Fixed</th>
              <th>Win %</th>
              <th>Mean</th>
              <th>Median</th>
              <th>P10</th>
              <th>P90</th>
              <th>Exp. regret</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    </section>
  `;
}

function renderPeopleBreakdown(
  input: HouseholdInput,
  inputMode: InputMode,
  comboLabel: string,
  bd: PersonBreakdown,
): string {
  const usageRows: string[] = [];
  if (inputMode.adultsTogether) {
    usageRows.push(`
      <tr>
        <td>Adults (both combined) — open play &amp; events (mean)</td>
        <td>${fmtMoney(bd.perPersonUsage[0] + bd.perPersonUsage[1])}</td>
      </tr>
    `);
  } else {
    usageRows.push(`
      <tr>
        <td>${escapeHtml(input[0].name)} — open play &amp; events (mean)</td>
        <td>${fmtMoney(bd.perPersonUsage[0])}</td>
      </tr>
      <tr>
        <td>${escapeHtml(input[1].name)} — open play &amp; events (mean)</td>
        <td>${fmtMoney(bd.perPersonUsage[1])}</td>
      </tr>
    `);
  }

  if (inputMode.kidsTogether) {
    usageRows.push(`
      <tr>
        <td>Kids (both combined) — open play &amp; events (mean)</td>
        <td>${fmtMoney(bd.perPersonUsage[2] + bd.perPersonUsage[3])}</td>
      </tr>
    `);
  } else {
    usageRows.push(`
      <tr>
        <td>${escapeHtml(input[2].name)} — open play &amp; events (mean)</td>
        <td>${fmtMoney(bd.perPersonUsage[2])}</td>
      </tr>
      <tr>
        <td>${escapeHtml(input[3].name)} — open play &amp; events (mean)</td>
        <td>${fmtMoney(bd.perPersonUsage[3])}</td>
      </tr>
    `);
  }

  return `
    <section class="panel">
      <h2>Expected cost breakdown (recommended plan)</h2>
      <p class="section-desc">${escapeHtml(comboLabel)} — averaged across all simulated years.</p>
      <div class="table-wrap">
        <table class="data-table" data-testid="tbl-people">
          <thead>
            <tr>
              <th>Component</th>
              <th>Mean annual cost</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Adult membership fee(s)</td>
              <td>${fmtMoney(bd.fixedAdults)}</td>
            </tr>
            <tr>
              <td>Kid add-on / Junior fee(s)</td>
              <td>${fmtMoney(bd.fixedKids)}</td>
            </tr>
            <tr>
              <td>GOPB family membership paid separately</td>
              <td>${fmtMoney(bd.gopb)}</td>
            </tr>
            ${usageRows.join('')}
            <tr>
              <td>Reserved court fees (mean, per-player across household)</td>
              <td>${fmtMoney(bd.court)}</td>
            </tr>
            <tr class="total-row">
              <td>Expected annual total</td>
              <td>${fmtMoney(bd.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  `;
}

function renderHeadToHeadBody(h2h: HeadToHeadComparison): string {
  if (h2h.comboA.id === h2h.comboB.id) {
    return `<p class="section-desc" style="margin: 0.5rem 0 0;">Select two different plans above to compare them head-to-head.</p>`;
  }

  const gapSign = h2h.feeGap >= 0 ? '+' : '-';
  const absFeeGap = Math.abs(h2h.feeGap);
  const absNetGap = Math.abs(h2h.netGapMean);

  let summaryHtml: string;
  if (h2h.feeGap <= 0) {
    summaryHtml = `<strong>${escapeHtml(h2h.comboB.label)}</strong> already has a lower or equal fixed cost than <strong>${escapeHtml(h2h.comboA.label)}</strong>. Swap Plan A and Plan B to see upgrade break-even thresholds.`;
  } else if (h2h.netGapMean <= 0) {
    summaryHtml = `At your modeled play, <strong>${escapeHtml(h2h.comboB.label)}</strong> already saves <strong>${fmtMoney(absNetGap)}/yr</strong> on average vs <strong>${escapeHtml(h2h.comboA.label)}</strong> (winning <strong>${fmtPct(h2h.bWinShare)}</strong> of simulated years head-to-head).`;
  } else {
    const mixNote =
      h2h.extraPlayPctToFlip !== null
        ? ` — roughly <strong>+${Math.round(h2h.extraPlayPctToFlip * 100)}% more play</strong> at your current activity mix, or any single item below`
        : '';
    summaryHtml = `On top of your modeled play, <strong>${escapeHtml(h2h.comboB.label)}</strong> still needs <strong>${fmtMoney(h2h.netGapMean)}/yr (${fmtMoney(h2h.netGapMean / 12)}/mo)</strong> in extra usage to break even against <strong>${escapeHtml(h2h.comboA.label)}</strong>${mixNote}.`;
  }

  const tableHtml =
    h2h.items.length > 0
      ? `
      <div class="table-wrap" style="margin-top: 0.7rem;">
        <table class="data-table" data-testid="tbl-h2h">
          <thead>
            <tr>
              <th>Activity</th>
              <th>Saves / unit</th>
              <th>Full gap (from 0)</th>
              <th>Extra above modeled play</th>
            </tr>
          </thead>
          <tbody>
            ${h2h.items
              .map((it) => {
                const isCourt = it.activity.toLowerCase().includes('court');
                const fullNote = isCourt
                  ? ` <span class="muted-sub">(${fmtNum(it.fullUnitsToBreakEven / 4, 0)} 4p hrs)</span>`
                  : ` <span class="muted-sub">(${fmtNum(it.fullUnitsToBreakEven / 52, 1)}/wk)</span>`;
                const extraCell =
                  h2h.netGapMean <= 0
                    ? `<span class="best-text">Already broken even</span>`
                    : `${fmtNum(it.extraUnitsFromModeled, 1)}${
                        isCourt
                          ? ` <span class="muted-sub">(${fmtNum(it.extraUnitsFromModeled / 4, 1)} 4p hrs)</span>`
                          : ` <span class="muted-sub">(${fmtNum(it.extraUnitsFromModeled / 52, 1)}/wk)</span>`
                      }`;
                return `
                  <tr>
                    <td>${escapeHtml(it.activity)}</td>
                    <td>$${fmtNum(it.ratePerUnitSaved, 2)}</td>
                    <td><strong>${fmtNum(it.fullUnitsToBreakEven, 1)}</strong>${fullNote}</td>
                    <td>${extraCell}</td>
                  </tr>
                `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `
      : '';

  return `
    <div class="rec-metrics" style="margin-top: 0.75rem;">
      <div class="metric-box">
        <div class="metric-label">Head-to-head win %</div>
        <div class="metric-value" style="font-size: 1rem;">A ${fmtPct(h2h.aWinShare)} · B ${fmtPct(h2h.bWinShare)}</div>
        <div class="metric-sub">${h2h.tieShare > 0.001 ? `Ties: ${fmtPct(h2h.tieShare)}` : 'Across all simulated years'}</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Fixed-fee jump (A → B)</div>
        <div class="metric-value">${gapSign}${fmtMoney(absFeeGap)}/yr</div>
        <div class="metric-sub">${gapSign}${fmtMoney(absFeeGap / 12)}/mo</div>
      </div>
      <div class="metric-box">
        <div class="metric-label">Expected annual cost</div>
        <div class="metric-value" style="font-size: 1rem;">A ${fmtMoney(h2h.meanA)} vs B ${fmtMoney(h2h.meanB)}</div>
        <div class="metric-sub">P90: A ${fmtMoney(h2h.p90A)} vs B ${fmtMoney(h2h.p90B)}</div>
      </div>
    </div>
    <p class="driver-headline" style="margin: 0.65rem 0 0;">${summaryHtml}</p>
    ${tableHtml}
  `;
}

function renderBreakEvens(
  rows: BreakEvenRow[],
  simpleSim: SimResult,
  defaultIdxA: number,
  defaultIdxB: number,
  cfg: PricingConfig,
): string {
  const optionsA = simpleSim.combos
    .map(
      (c, i) =>
        `<option value="${i}"${i === defaultIdxA ? ' selected' : ''}>${escapeHtml(c.label)} (${fmtMoney(c.fixedCost)}/yr)</option>`,
    )
    .join('');
  const optionsB = simpleSim.combos
    .map(
      (c, i) =>
        `<option value="${i}"${i === defaultIdxB ? ' selected' : ''}>${escapeHtml(c.label)} (${fmtMoney(c.fixedCost)}/yr)</option>`,
    )
    .join('');

  const initialH2H = headToHeadBreakEven(simpleSim, defaultIdxA, defaultIdxB, cfg);

  const cards = rows
    .map(
      (row) => `
      <div class="be-card">
        <div class="be-header">
          <span class="be-title">${escapeHtml(row.from)} → ${escapeHtml(row.to)}</span>
          <span class="be-gap">+${fmtMoney(row.feeGap)}/yr</span>
        </div>
        ${row.note ? `<p class="be-note">${escapeHtml(row.note)}</p>` : ''}
        <ul class="be-items">
          ${row.items
            .map(
              (item) =>
                `<li>${escapeHtml(item.activity)}: <strong>${fmtNum(item.unitsToBreakEven, 1)}</strong> (saves $${fmtNum(item.ratePerUnitSaved, 2)}/unit)</li>`,
            )
            .join('')}
        </ul>
      </div>
    `,
    )
    .join('');

  return `
    <section class="panel">
      <h2>Break-even analysis</h2>
      <p class="section-desc">Compare any two plans head-to-head against your simulated year, or inspect static tier-jump thresholds below.</p>

      <div class="h2h-box" data-testid="be-head-to-head">
        <h3>Head-to-head plan comparison</h3>
        <div class="h2h-selects">
          <div class="field-group">
            <label for="sel-be-plan-a">Plan A (baseline)</label>
            <select id="sel-be-plan-a" class="select-input" data-testid="sel-be-plan-a">
              ${optionsA}
            </select>
          </div>
          <div class="field-group">
            <label for="sel-be-plan-b">Plan B (upgrade)</label>
            <select id="sel-be-plan-b" class="select-input" data-testid="sel-be-plan-b">
              ${optionsB}
            </select>
          </div>
        </div>
        <div data-testid="be-h2h-body">
          ${renderHeadToHeadBody(initialH2H)}
        </div>
      </div>

      <h3 style="margin: 1rem 0 0.5rem;">Static break-even thresholds (from zero play)</h3>
      <div class="be-list" data-testid="tbl-breakeven">
        ${cards}
      </div>
    </section>
  `;
}

function renderConsiderations(
  activeSim: SimResult,
  rows: DisplayRow[],
  cfg: PricingConfig,
  beRows: BreakEvenRow[],
): string {
  const top3Combos = rows.slice(0, 3).map((s) => activeSim.combos[s.repIndex]!);
  const eagleInTop3 = top3Combos.some(
    (c) => c.adults.tiers[0] === 'eagle' || c.adults.tiers[1] === 'eagle',
  );

  const freedomWinShare = rows
    .filter((s) => {
      const c = activeSim.combos[s.repIndex]!;
      return c.adults.tiers[0] === 'freedom' || c.adults.tiers[1] === 'freedom';
    })
    .reduce((acc, s) => acc + s.winShare, 0);

  const cplGoldenToFreedom = beRows.find((r) => r.from === 'Couple Golden Eagle');
  const freedomFlipHint =
    cplGoldenToFreedom && cplGoldenToFreedom.items.length > 0
      ? cplGoldenToFreedom.items
          .slice(0, 2)
          .map((it) => `~${Math.ceil(it.unitsToBreakEven)} ${it.activity.toLowerCase()}`)
          .join(' or ')
      : 'additional court hours or club events';

  const bullets: string[] = [];

  if (eagleInTop3) {
    bullets.push(
      `<strong>Mid-year upgrade safety valve:</strong> Eagle appears in your top 3 plans. KBPP lets Eagle members upgrade to Golden Eagle mid-year by paying only the difference, so starting on Eagle keeps your downside capped if indoor play picks up.`,
    );
  }

  bullets.push(
    `<strong>Per-player court billing (Town Hall rule):</strong> Court reservation fees are charged to each player on the court based on their own membership tier (full court ÷ 4: Daily $${cfg.rates.daily.crOut}/$${cfg.rates.daily.crIn}, Eagle $${cfg.rates.eagle.crOut}/$${cfg.rates.eagle.crIn}, Golden $${cfg.rates.golden.crOut}/$${cfg.rates.golden.crIn}, Freedom $0). One family member on Freedom Eagle does not make courts free for other family members.`,
  );
  bullets.push(
    `<strong>Couple discount:</strong> Couple rates (Eagle ${fmtMoney(cfg.coupleFee.eagle)}, Golden Eagle ${fmtMoney(cfg.coupleFee.golden)}, Freedom Eagle ${fmtMoney(cfg.coupleFee.freedom)}) apply only when both adults choose the same paid tier. Mixed-tier adult plans are priced as two individual memberships.`,
  );
  bullets.push(
    `<strong>Booking windows:</strong> Standard: Daily 2 days, Eagle 7 days, Golden &amp; Freedom 12 days. Phase 1 Early Bird extends this to 10 days on Eagle and 15 days on Golden &amp; Freedom.`,
  );
  bullets.push(
    `<strong>Concurrent court limit &amp; no-shows:</strong> Each membership can hold 1 concurrent court reservation at a time. Check-in is required; no-shows or playing without registering are charged $5/hr.`,
  );
  bullets.push(
    `<strong>Weather sensitivity:</strong> Rain can cancel outdoor reservations, and Oklahoma weather often pushes play indoors. Try raising your % indoor range to stress-test the recommendation.`,
  );

  if (freedomWinShare < 0.5) {
    bullets.push(
      `<strong>Behavioral effect of unlimited plans:</strong> Prepaid unlimited plans often encourage extra play. Right now plans with Freedom Eagle win ${fmtPct(freedomWinShare)} of simulated years—for a Couple Golden→Freedom jump (+${fmtMoney(cfg.coupleFee.freedom - cfg.coupleFee.golden)}/yr standard), it takes about ${escapeHtml(freedomFlipHint)} to break even.`,
    );
  } else {
    bullets.push(
      `<strong>Behavioral effect of unlimited plans:</strong> Prepaid unlimited plans tend to encourage playing even more, which further favors Freedom Eagle once fixed fees are paid.`,
    );
  }

  bullets.push(
    `<strong>GOPB rules:</strong> Under your current setting (${cfg.gopb.coveredRule === 'allPaidAdults' ? 'both adults must hold paid KBPP plans' : 'at least one paid adult covers GOPB'}), paid plans waive the ${fmtMoney(cfg.gopb.familyFee)} GOPB family fee (extending an existing term by 12 months). On Daily with GOPB, members get $${cfg.gopb.dailyEventDiscount} off club events and $${cfg.gopb.dailyCourtDiscount.toFixed(2)}/hr per-person off courts (must call the club to apply; open play is not discounted).`,
  );
  bullets.push(
    `<strong>Covered events vs billed separately:</strong> Regular club events (Round Robins, King/Queen of the Court, Shootouts, Cream of the Crop, Up &amp; Down the River) use your plan's club event rate. Ladders, Leagues, DUPR sessions, lessons, clinics, drills, and tournaments are billed separately on every plan (including Freedom Eagle). Daily members taking a lesson also pay +$10 indoor daily rate.`,
  );
  bullets.push(
    `<strong>Payment options:</strong> Phase 1 Early Bird requires Pay in Full (card charged Feb 1, 2027). Starting Feb 1 on standard plans, Easy 3-Pay (0% interest) is available on all tiers and monthly billing ($35/mo, 2 months up front) is available on Eagle Outdoor only.`,
  );
  bullets.push(
    cfg.earlyBird.enabled
      ? `<strong>Phase 1 Early Bird is ON:</strong> Paid memberships &amp; attached kid add-ons are annualized over ${12 + cfg.earlyBird.bonusMonths} months (Feb 1, 2027 – Apr 1, 2028) and include Phase 1 free club events (Eagle Couple ${cfg.earlyBird.freeEvents.eagleCouple}, Golden Couple ${cfg.earlyBird.freeEvents.goldenCouple}). Toggle it off in Simulation settings to compare standard 12-month renewal pricing.`
      : `<strong>Phase 1 Early Bird (active through Jan 17) is OFF:</strong> Every Phase 1 plan—including Freedom Eagle—gets ${cfg.earlyBird.bonusMonths} free months (14 months for the price of 12) plus free club events on Eagle &amp; Golden. Turn on the Early Bird toggle in Simulation settings to include these year-1 perks.`,
  );

  return `
    <section class="panel">
      <h2>Things to consider</h2>
      <ul class="considerations-list" data-testid="considerations">
        ${bullets.map((b) => `<li>${b}</li>`).join('')}
      </ul>
    </section>
  `;
}

function renderShowYourWork(
  input: HouseholdInput,
  settings: SimSettings,
  cfg: PricingConfig,
  activeSim: SimResult,
  recommended: DisplayRow,
  simpleCount: number,
  totalGroups: number,
  totalCombos: number,
  viewMode: ViewMode,
): string {
  const rateRows = TIERS.map((t) => {
    const r = cfg.rates[t];
    return `
      <tr>
        <td>${TIER_NAMES[t]}</td>
        <td>${fmtMoney(cfg.individualFee[t])}</td>
        <td>${t === 'daily' ? '—' : fmtMoney(cfg.coupleFee[t])}</td>
        <td>$${r.opOut} / $${r.opIn}</td>
        <td>$${r.crOut} / $${r.crIn}</td>
        <td>$${r.evOut} / $${r.evIn}</td>
      </tr>
    `;
  }).join('');

  const pertRows = input
    .flatMap((person) =>
      PARAMS.map((param) => {
        const range = person[param];
        const pp = pertParams(range.min, range.mode, range.max);
        return `
          <tr>
            <td>${escapeHtml(person.name)} · ${PARAM_NAMES[param]}</td>
            <td>${range.min} / ${range.mode} / ${range.max}</td>
            <td>${pp.alpha.toFixed(2)}</td>
            <td>${pp.beta.toFixed(2)}</td>
            <td>${pp.mean.toFixed(2)}</td>
            <td>${pp.sd.toFixed(2)}</td>
          </tr>
        `;
      }),
    )
    .join('');

  const corr = correlationMatrix(settings);
  const corrLabels = input.map((p) => p.name);
  const corrRows = corr
    .map(
      (row, i) => `
      <tr>
        <td>${escapeHtml(corrLabels[i]!)}</td>
        ${row.map((v) => `<td>${v.toFixed(2)}</td>`).join('')}
      </tr>
    `,
    )
    .join('');

  const sampleRows = activeSim.sampleYears
    .map((year, idx) => {
      const best = activeSim.combos[activeSim.bestIndex[idx]!]!;
      const label = viewMode === 'household' ? canonicalComboLabel(best) : best.label;
      const cost = activeSim.bestCost[idx]!;
      const pCells = year
        .map(
          (py) =>
            `<td>${py.openPlay} / ${py.events} / ${py.courtHours} (${py.indoorPct.toFixed(0)}%)</td>`,
        )
        .join('');
      return `
        <tr>
          <td>#${idx + 1}</td>
          ${pCells}
          <td>${escapeHtml(label)}</td>
          <td>${fmtMoney(cost)}</td>
        </tr>
      `;
    })
    .join('');

  return `
    <details class="panel" data-testid="show-work">
      <summary>Show your work (methodology, parameters &amp; sample years)</summary>
      <div class="details-body">
        <div class="work-section">
          <h4>1. Pricing table used</h4>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Tier</th>
                  <th>Indiv.</th>
                  <th>Couple</th>
                  <th>Open play out/in</th>
                  <th>Court/person/hr out/in</th>
                  <th>Events out/in</th>
                </tr>
              </thead>
              <tbody>${rateRows}</tbody>
            </table>
          </div>
          <p class="section-desc" style="margin-top: 0.45rem;">
            Kid fees: Daily $0 · Eagle add-on ${fmtMoney(cfg.kidFee.eagleAddOn)} · Golden add-on ${fmtMoney(cfg.kidFee.goldenAddOn)} · Freedom add-on ${fmtMoney(cfg.kidFee.freedomAddOn)} · Junior ${fmtMoney(cfg.kidFee.junior)}.
            Matching plans (Simple view): <strong>${simpleCount}</strong> · Full enumerated combos: <strong>${totalCombos}</strong> (${totalGroups} household groups).
          </p>
        </div>

        <div class="work-section">
          <h4>2. PERT parameters (α, β, mean, SD)</h4>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Input</th>
                  <th>Min / Mode / Max</th>
                  <th>α</th>
                  <th>β</th>
                  <th>Mean</th>
                  <th>SD</th>
                </tr>
              </thead>
              <tbody>${pertRows}</tbody>
            </table>
          </div>
        </div>

        <div class="work-section">
          <h4>3. Household correlation matrix (Gaussian copula)</h4>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Person</th>
                  ${corrLabels.map((n) => `<th>${escapeHtml(n)}</th>`).join('')}
                </tr>
              </thead>
              <tbody>${corrRows}</tbody>
            </table>
          </div>
          <p class="section-desc" style="margin-top: 0.45rem;">
            Kids capped at higher adult count: <strong>${settings.kidsOnlyWithParent ? 'Yes' : 'No'}</strong> · Seed: <strong>${settings.seed}</strong>.
          </p>
        </div>

        <div class="work-section">
          <h4>4. Cost formula &amp; GOPB rules</h4>
          <pre class="formula-block">evDisc(tier) = (tier === 'daily' &amp;&amp; gopbMember) ? ${cfg.gopb.dailyEventDiscount} : 0
crDisc(tier) = (tier === 'daily' &amp;&amp; gopbMember) ? ${cfg.gopb.dailyCourtDiscount} : 0
inside = round(count * indoorPct / 100), outside = count - inside

For each person i (using that person's own tier r = rates[tier_i]):
  op_i    = opOut*r.opOut + opIn*r.opIn
  ev_i    = evOut*max(0, r.evOut - evDisc(tier_i)) + evIn*max(0, r.evIn - evDisc(tier_i))
  court_i = crOut*max(0, r.crOut - crDisc(tier_i)) + crIn*max(0, r.crIn - crDisc(tier_i))

total = fixedAdults + fixedKids + gopbPaid + Σ(op_i + ev_i + court_i) - earlyBirdFreeEventCredit

GOPB rule: covered = ${cfg.gopb.coveredRule === 'allPaidAdults' ? '(a1 != daily && a2 != daily)' : '(a1 != daily || a2 != daily)'}; keep = ${cfg.gopb.keep}; familyFee = $${cfg.gopb.familyFee}.
Early Bird: ${cfg.earlyBird.enabled ? `ON (${12 + cfg.earlyBird.bonusMonths} mo for price of 12 → annualize paid fees × 12/${12 + cfg.earlyBird.bonusMonths}; free events: Eagle ${cfg.earlyBird.freeEvents.eagleInd}/${cfg.earlyBird.freeEvents.eagleCouple}, Golden ${cfg.earlyBird.freeEvents.goldenInd}/${cfg.earlyBird.freeEvents.goldenCouple})` : 'OFF (standard 12-month pricing)'}.</pre>
        </div>

        <div class="work-section">
          <h4>5. First 25 simulated years</h4>
          <p class="section-desc">Each person column shows <code>openPlay / events / courtHours (indoor%)</code>.</p>
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Iter</th>
                  ${corrLabels.map((n) => `<th>${escapeHtml(n)}</th>`).join('')}
                  <th>Cheapest plan</th>
                  <th>Cost</th>
                </tr>
              </thead>
              <tbody>${sampleRows}</tbody>
            </table>
          </div>
        </div>

        <div class="work-section">
          <h4>6. Monte Carlo convergence</h4>
          <p class="section-desc">
            With N = ${activeSim.iterations.toLocaleString('en-US')} simulated years, the standard error of the top plan's win share is
            SE = √(p(1 − p) / N) = <strong>±${fmtPct(recommended.winSE)}</strong> (95% CI ≈ ±${fmtPct(1.96 * recommended.winSE)}).
          </p>
        </div>
      </div>
    </details>
  `;
}

export function renderResults(
  root: HTMLElement,
  input: HouseholdInput,
  settings: SimSettings,
  cfg: PricingConfig,
  inputMode: InputMode,
  viewMode: ViewMode,
  sim: SimResult,
  analysis: Analysis,
  onChangeViewMode: (next: ViewMode) => void,
): void {
  cancelPendingResults();

  const simpleSim = filterSimResult(sim, isSimpleCombo);
  const household = groupAnalysisByHousehold(sim, analysis);

  const activeSim = viewMode === 'simple' ? simpleSim : sim;
  const activeAnalysis = viewMode === 'simple' ? analyze(simpleSim) : analysis;

  const { rows, recommended, lowestMean, lowestRegret } = buildDisplayRows(
    activeSim,
    activeAnalysis,
    household,
    viewMode,
  );

  const repCombo = activeSim.combos[recommended.repIndex]!;
  const breakdown = meanBreakdown(repCombo, input, settings, cfg);
  const recDetailed = activityBreakdown(repCombo, input, settings, cfg);
  const tierDrivers = tierDriversComparison(sim, input, settings, cfg);
  const capComparison = compareToAllYouCanPlayCap(activeSim, recommended.repIndex);
  const beRows = breakEvens(cfg);

  // Default head-to-head plans: Family Eagle (Couple Eagle + 2× Eagle kids) vs Family Freedom (Couple Freedom + 2× Freedom kids)
  const defaultIdxA = Math.max(
    0,
    simpleSim.combos.findIndex((c) => c.id === 'couple-eagle|k1-eagleAddOn|k2-eagleAddOn|gopb-0'),
  );
  let defaultIdxB = simpleSim.combos.findIndex(
    (c) => c.id === 'couple-freedom|k1-freedomAddOn|k2-freedomAddOn|gopb-0',
  );
  if (defaultIdxB < 0) {
    defaultIdxB = simpleSim.combos.findIndex(
      (c) => c.id === 'couple-freedom|k1-goldenAddOn|k2-goldenAddOn|gopb-0',
    );
  }
  if (defaultIdxB < 0) defaultIdxB = simpleSim.combos.length - 1;

  root.innerHTML = `
    <div class="results-stack">
      ${renderViewToggle(viewMode, simpleSim.combos.length, household.groups.length, sim.combos.length)}

      ${renderRecommendationCard(
        activeSim,
        input,
        inputMode,
        viewMode,
        recommended,
        lowestMean,
        lowestRegret,
        activeAnalysis.optimal.mean,
      )}

      ${renderCapComparisonCard(capComparison, recommended.label, cfg)}

      ${renderPriceDriversSection(recommended.label, recDetailed, tierDrivers)}

      <section class="panel">
        <h2>Win share by ${viewMode === 'simple' ? 'matching plan' : viewMode === 'household' ? 'household plan' : 'combination'}</h2>
        <p class="section-desc">Percentage of simulated years each option finished cheapest (top 8 plus all others).</p>
        <div class="chart-box">
          <canvas data-testid="chart-wins" aria-label="Win share bar chart"></canvas>
        </div>
      </section>

      <section class="panel">
        <h2>Annual cost distributions</h2>
        <p class="section-desc">40-bin distributions for the top 4 plans alongside the hindsight "best each year" curve.</p>
        <div class="chart-box">
          <canvas data-testid="chart-hist" aria-label="Cost distribution chart"></canvas>
        </div>
      </section>

      ${renderComparisonTable(rows, viewMode)}

      ${renderPeopleBreakdown(input, inputMode, recommended.label, breakdown)}

      <section class="panel">
        <h2>Sensitivity analysis (tornado)</h2>
        <p class="section-desc">How the recommended plan's win share shifts when each uncertain input is pinned to its Least vs Most estimate.</p>
        <div class="chart-box tall">
          <canvas data-testid="chart-tornado" aria-label="Sensitivity tornado chart"></canvas>
        </div>
        <div data-tornado-status class="section-desc" style="margin-top: 0.5rem;">Computing sensitivity…</div>
        <ul class="tornado-flips" data-tornado-flips hidden></ul>
      </section>

      ${renderBreakEvens(beRows, simpleSim, defaultIdxA, defaultIdxB, cfg)}

      ${renderConsiderations(activeSim, rows, cfg, beRows)}

      ${renderShowYourWork(
        input,
        settings,
        cfg,
        activeSim,
        recommended,
        simpleSim.combos.length,
        household.groups.length,
        sim.combos.length,
        viewMode,
      )}
    </div>
  `;

  root.hidden = false;

  root.querySelector<HTMLButtonElement>('[data-testid="btn-view-simple"]')?.addEventListener('click', () => {
    if (viewMode !== 'simple') onChangeViewMode('simple');
  });
  root.querySelector<HTMLButtonElement>('[data-testid="btn-view-household"]')?.addEventListener('click', () => {
    if (viewMode !== 'household') onChangeViewMode('household');
  });
  root.querySelector<HTMLButtonElement>('[data-testid="btn-view-detailed"]')?.addEventListener('click', () => {
    if (viewMode !== 'detailed') onChangeViewMode('detailed');
  });

  // Wire up interactive head-to-head break-even plan dropdowns
  const selA = root.querySelector<HTMLSelectElement>('[data-testid="sel-be-plan-a"]');
  const selB = root.querySelector<HTMLSelectElement>('[data-testid="sel-be-plan-b"]');
  const h2hBody = root.querySelector<HTMLElement>('[data-testid="be-h2h-body"]');
  const updateH2H = () => {
    if (!selA || !selB || !h2hBody) return;
    const idxA = Number(selA.value);
    const idxB = Number(selB.value);
    const h2h = headToHeadBreakEven(simpleSim, idxA, idxB, cfg);
    h2hBody.innerHTML = renderHeadToHeadBody(h2h);
  };
  selA?.addEventListener('change', updateH2H);
  selB?.addEventListener('change', updateH2H);

  const chartRows: ChartPlanRow[] = rows.map((r) => ({
    label: r.label,
    winShare: r.winShare,
    repIndex: r.repIndex,
  }));

  const driversCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-drivers"]');
  const winsCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-wins"]');
  const histCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-hist"]');
  if (driversCanvas) renderDriversChart(driversCanvas, tierDrivers);
  if (winsCanvas) renderWinShareChart(winsCanvas, chartRows);
  if (histCanvas) renderHistogramChart(histCanvas, activeSim, chartRows);

  // Defer tornado sensitivity so main results paint immediately.
  tornadoTimer = window.setTimeout(() => {
    tornadoTimer = null;
    const sensRows: SensitivityRow[] = sensitivity(
      input,
      settings,
      cfg,
      recommended.keyOrId,
      1000,
      {
        adultsTogether: inputMode.adultsTogether,
        kidsTogether: inputMode.kidsTogether,
        groupByHousehold: viewMode === 'household',
        simpleOnly: viewMode === 'simple',
      },
    );
    const tornadoCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-tornado"]');
    const statusEl = root.querySelector<HTMLElement>('[data-tornado-status]');
    const flipsEl = root.querySelector<HTMLUListElement>('[data-tornado-flips]');

    if (sensRows.length === 0) {
      if (statusEl) {
        statusEl.textContent = 'All inputs have Least = Most, so there is no parameter uncertainty to vary.';
      }
      return;
    }

    if (tornadoCanvas) {
      renderTornadoChart(tornadoCanvas, sensRows, recommended.label);
    }
    if (statusEl) {
      statusEl.textContent = 'Green = higher input favors recommended plan; amber = higher input reduces its win share.';
    }

    if (flipsEl) {
      const flips: string[] = [];
      for (const row of sensRows.slice(0, 8)) {
        const minChanged = row.recAtMinLabel !== recommended.label;
        const maxChanged = row.recAtMaxLabel !== recommended.label;
        if (minChanged || maxChanged) {
          const parts: string[] = [];
          if (minChanged) parts.push(`at Least → ${escapeHtml(row.recAtMinLabel)}`);
          if (maxChanged) parts.push(`at Most → ${escapeHtml(row.recAtMaxLabel)}`);
          flips.push(`<li><strong>${escapeHtml(row.label)}:</strong> ${parts.join('; ')}</li>`);
        }
      }
      if (flips.length > 0) {
        flipsEl.innerHTML = flips.join('');
        flipsEl.hidden = false;
      }
    }
  }, 0);
}
