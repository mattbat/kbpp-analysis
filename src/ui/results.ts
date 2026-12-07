import {
  breakEvens,
  meanBreakdown,
  sensitivity,
  type Analysis,
  type BreakEvenRow,
  type PersonBreakdown,
  type SensitivityRow,
} from '../analysis.ts';
import { pertParams } from '../pert.ts';
import { TIERS, type PricingConfig, type Tier } from '../pricing.ts';
import { correlationMatrix } from '../random.ts';
import { PARAMS, type HouseholdInput, type SimResult, type SimSettings } from '../simulate.ts';
import { renderHistogramChart, renderTornadoChart, renderWinShareChart } from './charts.ts';
import { escapeHtml, fmtMoney, fmtNum, fmtPct } from './format.ts';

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

function renderRecommendationCard(sim: SimResult, analysis: Analysis): string {
  const recStats = analysis.stats[0]!;
  const recCombo = sim.combos[recStats.index]!;
  const lowestMeanCombo = sim.combos[analysis.lowestMeanIndex]!;
  const lowestMeanStats = analysis.stats.find((s) => s.index === analysis.lowestMeanIndex)!;
  const lowestRegretCombo = sim.combos[analysis.lowestRegretIndex]!;
  const lowestRegretStats = analysis.stats.find((s) => s.index === analysis.lowestRegretIndex)!;

  const altNotes: string[] = [];
  if (analysis.lowestMeanIndex !== analysis.recommendedIndex) {
    altNotes.push(
      `<strong>Lowest expected cost:</strong> ${escapeHtml(lowestMeanCombo.label)} (mean ${fmtMoney(lowestMeanStats.mean)}, avg regret ${fmtMoney(lowestMeanStats.meanRegret)}).`,
    );
  }
  if (
    analysis.lowestRegretIndex !== analysis.recommendedIndex &&
    analysis.lowestRegretIndex !== analysis.lowestMeanIndex
  ) {
    altNotes.push(
      `<strong>Lowest expected regret:</strong> ${escapeHtml(lowestRegretCombo.label)} (mean ${fmtMoney(lowestRegretStats.mean)}, avg regret ${fmtMoney(lowestRegretStats.meanRegret)}).`,
    );
  }

  return `
    <section class="panel rec-card" data-testid="rec-card">
      <div class="rec-eyebrow">Most Often Cheapest</div>
      <h2 class="rec-title">${escapeHtml(recCombo.label)}</h2>
      <p style="margin: 0 0 0.35rem; font-size: 0.92rem;">
        Cheapest in <strong>${fmtPct(recStats.winShare)}</strong> of ${sim.iterations.toLocaleString('en-US')} simulated years
        <span style="color: var(--muted);">(±${fmtPct(recStats.winSE)} SE)</span>
      </p>
      <div class="rec-metrics">
        <div class="metric-box">
          <div class="metric-label">Expected annual cost</div>
          <div class="metric-value">${fmtMoney(recStats.mean)}</div>
          <div class="metric-sub">Fixed: ${fmtMoney(recCombo.fixedCost)}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">Typical range (P10–P90)</div>
          <div class="metric-value">${fmtMoney(recStats.p10)}–${fmtMoney(recStats.p90)}</div>
          <div class="metric-sub">Median: ${fmtMoney(recStats.median)}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">Expected regret</div>
          <div class="metric-value">${fmtMoney(recStats.meanRegret)}</div>
          <div class="metric-sub">Optimal mean: ${fmtMoney(analysis.optimal.mean)}</div>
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

function renderComparisonTable(sim: SimResult, analysis: Analysis): string {
  const top10 = analysis.stats.slice(0, 10);

  const minFixed = Math.min(...top10.map((s) => sim.combos[s.index]!.fixedCost));
  const maxWin = Math.max(...top10.map((s) => s.winShare));
  const minMean = Math.min(...top10.map((s) => s.mean));
  const minMedian = Math.min(...top10.map((s) => s.median));
  const minP10 = Math.min(...top10.map((s) => s.p10));
  const minP90 = Math.min(...top10.map((s) => s.p90));
  const minRegret = Math.min(...top10.map((s) => s.meanRegret));

  const rowsHtml = top10
    .map((st) => {
      const combo = sim.combos[st.index]!;
      const isRec = st.index === analysis.recommendedIndex;
      const cls = (cond: boolean) => (cond ? ' class="best-cell"' : '');
      return `
        <tr${isRec ? ' class="rec-row"' : ''}>
          <td>${escapeHtml(combo.label)}</td>
          <td${cls(combo.fixedCost === minFixed)}>${fmtMoney(combo.fixedCost)}</td>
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
      <h2>Top 10 household combinations</h2>
      <p class="section-desc">Sorted by how often each combination is cheapest. Highlighted cells mark the best value in each column.</p>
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
  comboLabel: string,
  bd: PersonBreakdown,
): string {
  const personRows = input
    .map(
      (p, idx) => `
      <tr>
        <td>${escapeHtml(p.name)} — open play &amp; events (mean)</td>
        <td>${fmtMoney(bd.perPersonUsage[idx]!)}</td>
      </tr>
    `,
    )
    .join('');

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
            ${personRows}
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
  analysis: Analysis,
  cfg: PricingConfig,
  beRows: BreakEvenRow[],
): string {
  const top3Combos = analysis.stats.slice(0, 3).map((s) => sim.combos[s.index]!);
  const eagleInTop3 = top3Combos.some(
    (c) => c.adults.tiers[0] === 'eagle' || c.adults.tiers[1] === 'eagle',
  );

  const freedomWinShare = analysis.stats
    .filter((s) => {
      const c = sim.combos[s.index]!;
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
  analysis: Analysis,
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
          <td>${escapeHtml(best.label)}</td>
          <td>${fmtMoney(cost)}</td>
        </tr>
      `;
    })
    .join('');

  const rec = analysis.stats[0]!;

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
            Total enumerated household combinations: <strong>${sim.combos.length}</strong>.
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
                  <th>Cheapest combo</th>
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
            SE = √(p(1 − p) / N) = <strong>±${fmtPct(rec.winSE)}</strong> (95% CI ≈ ±${fmtPct(1.96 * rec.winSE)}).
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
  sim: SimResult,
  analysis: Analysis,
): void {
  if (tornadoTimer !== null) {
    window.clearTimeout(tornadoTimer);
    tornadoTimer = null;
  }

  const recCombo = sim.combos[analysis.recommendedIndex]!;
  const breakdown = meanBreakdown(recCombo, input, settings, cfg);
  const beRows = breakEvens(cfg);

  root.innerHTML = `
    <div class="results-stack">
      ${renderRecommendationCard(sim, analysis)}

      <section class="panel">
        <h2>Win share by household plan</h2>
        <p class="section-desc">Percentage of simulated years each combination finished cheapest (top 8 plus all others).</p>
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

      ${renderComparisonTable(sim, analysis)}

      ${renderPeopleBreakdown(input, recCombo.label, breakdown)}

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

      ${renderConsiderations(sim, analysis, cfg, beRows)}

      ${renderShowYourWork(input, settings, cfg, sim, analysis)}
    </div>
  `;

  root.hidden = false;

  const winsCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-wins"]');
  const histCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-hist"]');
  if (winsCanvas) renderWinShareChart(winsCanvas, sim, analysis);
  if (histCanvas) renderHistogramChart(histCanvas, sim, analysis);

  // Defer tornado sensitivity so main results paint immediately.
  tornadoTimer = window.setTimeout(() => {
    tornadoTimer = null;
    const rows: SensitivityRow[] = sensitivity(input, settings, cfg, recCombo.id, 1000);
    const tornadoCanvas = root.querySelector<HTMLCanvasElement>('[data-testid="chart-tornado"]');
    const statusEl = root.querySelector<HTMLElement>('[data-tornado-status]');
    const flipsEl = root.querySelector<HTMLUListElement>('[data-tornado-flips]');

    if (rows.length === 0) {
      if (statusEl) {
        statusEl.textContent = 'All inputs have Least = Most, so there is no parameter uncertainty to vary.';
      }
      return;
    }

    if (tornadoCanvas) {
      renderTornadoChart(tornadoCanvas, rows, recCombo.label);
    }
    if (statusEl) {
      statusEl.textContent = 'Green = higher input favors recommended plan; amber = higher input reduces its win share.';
    }

    if (flipsEl) {
      const flips: string[] = [];
      for (const row of rows.slice(0, 8)) {
        const minChanged = row.recAtMinLabel !== recCombo.label;
        const maxChanged = row.recAtMaxLabel !== recCombo.label;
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
