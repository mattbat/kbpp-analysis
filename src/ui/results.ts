import {
  breakEvens,
  canonicalComboLabel,
  groupAnalysisByHousehold,
  meanBreakdown,
  sensitivity,
  type Analysis,
  type BreakEvenRow,
  type HouseholdAnalysis,
  type PersonBreakdown,
  type SensitivityRow,
} from '../analysis.ts';
import { pertParams } from '../pert.ts';
import { TIERS, type PricingConfig, type Tier } from '../pricing.ts';
import { correlationMatrix } from '../random.ts';
import { PARAMS, type HouseholdInput, type SimResult, type SimSettings } from '../simulate.ts';
import {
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
  sim: SimResult,
  analysis: Analysis,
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

  const rows: DisplayRow[] = analysis.stats.map((st) => {
    const combo = sim.combos[st.index]!;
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
  const lowestMean = rows.find((r) => r.repIndex === analysis.lowestMeanIndex) ?? recommended;
  const lowestRegret = rows.find((r) => r.repIndex === analysis.lowestRegretIndex) ?? recommended;
  return { rows, recommended, lowestMean, lowestRegret };
}

function renderViewToggle(viewMode: ViewMode, totalCombos: number, totalGroups: number): string {
  return `
    <div class="view-toggle-bar" data-testid="view-mode-bar">
      <div class="view-toggle-copy">
        <strong>Results view</strong>
        <span>
          ${
            viewMode === 'household'
              ? `Combining symmetric plans (${totalGroups} household options from ${totalCombos} combos)`
              : `Showing every Adult 1 / Adult 2 & Kid 1 / Kid 2 orientation (${totalCombos} combos)`
          }
        </span>
      </div>
      <div class="segmented-control" role="group" aria-label="Results view mode">
        <button
          type="button"
          class="seg-btn${viewMode === 'household' ? ' active' : ''}"
          data-testid="btn-view-household"
          aria-pressed="${viewMode === 'household'}"
        >Household</button>
        <button
          type="button"
          class="seg-btn${viewMode === 'detailed' ? ' active' : ''}"
          data-testid="btn-view-detailed"
          aria-pressed="${viewMode === 'detailed'}"
        >Per-person</button>
      </div>
    </div>
  `;
}

function renderRecommendationCard(
  sim: SimResult,
  input: HouseholdInput,
  inputMode: InputMode,
  viewMode: ViewMode,
  recommended: DisplayRow,
  lowestMean: DisplayRow,
  lowestRegret: DisplayRow,
  optimalMean: number,
): string {
  const repCombo = sim.combos[recommended.repIndex]!;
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
      <div class="rec-eyebrow">Most Often Cheapest</div>
      <h2 class="rec-title">${escapeHtml(recommended.label)}</h2>
      ${assignHint}
      <p style="margin: 0 0 0.35rem; font-size: 0.92rem;">
        Cheapest in <strong>${fmtPct(recommended.winShare)}</strong> of ${sim.iterations.toLocaleString('en-US')} simulated years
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

function renderComparisonTable(rows: DisplayRow[], viewMode: ViewMode): string {
  const top10 = rows.slice(0, 10);

  const minFixed = Math.min(...top10.map((s) => s.fixedCost));
  const maxWin = Math.max(...top10.map((s) => s.winShare));
  const minMean = Math.min(...top10.map((s) => s.mean));
  const minMedian = Math.min(...top10.map((s) => s.median));
  const minP10 = Math.min(...top10.map((s) => s.p10));
  const minP90 = Math.min(...top10.map((s) => s.p90));
  const minRegret = Math.min(...top10.map((s) => s.meanRegret));

  const rowsHtml = top10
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

  return `
    <section class="panel">
      <h2>Top 10 ${viewMode === 'household' ? 'household plans' : 'combinations'}</h2>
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
              <td>Household court reservations (mean, top-tier booker)</td>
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

function renderBreakEvens(rows: BreakEvenRow[]): string {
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
      <h2>Break-even thresholds</h2>
      <p class="section-desc">How many units of a single activity it takes to recover the annual fee jump between tiers.</p>
      <div class="be-list" data-testid="tbl-breakeven">
        ${cards}
      </div>
    </section>
  `;
}

function renderConsiderations(
  sim: SimResult,
  rows: DisplayRow[],
  cfg: PricingConfig,
  beRows: BreakEvenRow[],
): string {
  const top3Combos = rows.slice(0, 3).map((s) => sim.combos[s.repIndex]!);
  const eagleInTop3 = top3Combos.some(
    (c) => c.adults.tiers[0] === 'eagle' || c.adults.tiers[1] === 'eagle',
  );

  const freedomWinShare = rows
    .filter((s) => {
      const c = sim.combos[s.repIndex]!;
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
    `<strong>Booking windows:</strong> Daily 2 days in advance, Eagle 7 days, Golden Eagle and Freedom Eagle 12 days.`,
  );
  bullets.push(
    `<strong>Concurrent court limit:</strong> Each membership can hold only one concurrent court reservation at a time.`,
  );
  bullets.push(
    `<strong>Weather sensitivity:</strong> Rain can cancel outdoor reservations, and Oklahoma weather often pushes play indoors. Try raising your % indoor range to stress-test the recommendation.`,
  );

  if (freedomWinShare < 0.5) {
    bullets.push(
      `<strong>Behavioral effect of unlimited plans:</strong> Prepaid unlimited plans often encourage extra play. Right now plans with Freedom Eagle win ${fmtPct(freedomWinShare)} of simulated years—for a Couple Golden→Freedom jump (+${fmtMoney(cfg.coupleFee.freedom - cfg.coupleFee.golden)}), it takes about ${escapeHtml(freedomFlipHint)} to break even.`,
    );
  } else {
    bullets.push(
      `<strong>Behavioral effect of unlimited plans:</strong> Prepaid unlimited plans tend to encourage playing even more, which further favors Freedom Eagle once fixed fees are paid.`,
    );
  }

  bullets.push(
    `<strong>GOPB rules:</strong> Under your current setting (${cfg.gopb.coveredRule === 'allPaidAdults' ? 'both adults must hold paid KBPP plans' : 'at least one paid adult covers GOPB'}), paid plans waive the ${fmtMoney(cfg.gopb.familyFee)} GOPB family fee. When GOPB is paid separately on Daily, Daily events and Daily court bookings receive a $${cfg.gopb.dailyDiscount} discount (open play is not discounted).`,
  );
  bullets.push(
    `<strong>Exclusions:</strong> Lessons, clinics, drills, tournaments, and special events are billed separately on every plan.`,
  );
  bullets.push(
    `<strong>Easy 3-Pay:</strong> 0% interest financing does not change total annual cost.`,
  );
  bullets.push(
    `<strong>Early Bird excluded:</strong> Phase 1 Early Bird (Dec 11 – Jan 17) perks such as free months and bonus events are excluded from this standard-pricing analysis and would make paid memberships slightly cheaper in year 1.`,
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
  sim: SimResult,
  recommended: DisplayRow,
  totalGroups: number,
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

  const sampleRows = sim.sampleYears
    .map((year, idx) => {
      const best = sim.combos[sim.bestIndex[idx]!]!;
      const label = viewMode === 'household' ? canonicalComboLabel(best) : best.label;
      const cost = sim.bestCost[idx]!;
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
                  <th>Court/hr out/in</th>
                  <th>Events out/in</th>
                </tr>
              </thead>
              <tbody>${rateRows}</tbody>
            </table>
          </div>
          <p class="section-desc" style="margin-top: 0.45rem;">
            Kid fees: Daily $0 · Eagle add-on ${fmtMoney(cfg.kidFee.eagleAddOn)} · Golden add-on ${fmtMoney(cfg.kidFee.goldenAddOn)} · Junior ${fmtMoney(cfg.kidFee.junior)}.
            Enumerated combinations: <strong>${sim.combos.length}</strong> (${totalGroups} distinct household plans when combining symmetric A1/A2 &amp; Kid 1/Kid 2 pairs).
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
          <pre class="formula-block">bookerTier = adult tier with max TIER_RANK
disc(tier) = (tier === 'daily' &amp;&amp; gopbMember) ? ${cfg.gopb.dailyDiscount} : 0
inside = round(count * indoorPct / 100), outside = count - inside

usage_i = opOut*r.opOut + opIn*r.opIn
        + evOut*max(0, r.evOut - disc(tier_i))
        + evIn *max(0, r.evIn  - disc(tier_i))

court   = Σ(hOut)*max(0, rb.crOut - disc(bookerTier))
        + Σ(hIn) *max(0, rb.crIn  - disc(bookerTier))

total   = fixedAdults + fixedKids + gopbPaid + Σ(usage_i) + court

GOPB rule: covered = ${cfg.gopb.coveredRule === 'allPaidAdults' ? '(a1 != daily && a2 != daily)' : '(a1 != daily || a2 != daily)'}; keep = ${cfg.gopb.keep}; familyFee = $${cfg.gopb.familyFee}.</pre>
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
            With N = ${sim.iterations.toLocaleString('en-US')} simulated years, the standard error of the top plan's win share is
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

  const household = groupAnalysisByHousehold(sim, analysis);
  const { rows, recommended, lowestMean, lowestRegret } = buildDisplayRows(
    sim,
    analysis,
    household,
    viewMode,
  );

  const repCombo = sim.combos[recommended.repIndex]!;
  const breakdown = meanBreakdown(repCombo, input, settings, cfg);
  const beRows = breakEvens(cfg);

  root.innerHTML = `
    <div class="results-stack">
      ${renderViewToggle(viewMode, sim.combos.length, household.groups.length)}

      ${renderRecommendationCard(
        sim,
        input,
        inputMode,
        viewMode,
        recommended,
        lowestMean,
        lowestRegret,
        analysis.optimal.mean,
      )}

      <section class="panel">
        <h2>Win share by ${viewMode === 'household' ? 'household plan' : 'combination'}</h2>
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

      ${renderBreakEvens(beRows)}

      ${renderConsiderations(sim, rows, cfg, beRows)}

      ${renderShowYourWork(
        input,
        settings,
        cfg,
        sim,
        recommended,
        household.groups.length,
        viewMode,
      )}
    </div>
  `;

  root.hidden = false;

  root.querySelector<HTMLButtonElement>('[data-testid="btn-view-household"]')?.addEventListener('click', () => {
    if (viewMode !== 'household') onChangeViewMode('household');
  });
  root.querySelector<HTMLButtonElement>('[data-testid="btn-view-detailed"]')?.addEventListener('click', () => {
    if (viewMode !== 'detailed') onChangeViewMode('detailed');
  });

  const chartRows: ChartPlanRow[] = rows.map((r) => ({
    label: r.label,
    winShare: r.winShare,
    repIndex: r.repIndex,
  }));

  const winsCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-wins"]');
  const histCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-hist"]');
  if (winsCanvas) renderWinShareChart(winsCanvas, chartRows);
  if (histCanvas) renderHistogramChart(histCanvas, sim, chartRows);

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
