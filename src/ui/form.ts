import { clonePricing, DEFAULT_PRICING, PAID_TIERS, TIERS, type Tier, type UsageRates } from '../pricing.ts';
import { cholesky, correlationMatrix } from '../random.ts';
import { PARAMS, type ParamKey } from '../simulate.ts';
import { escapeHtml } from './format.ts';
import { defaultState, type AppState } from './state.ts';

const PARAM_META: Record<
  ParamKey,
  { label: string; isCount: boolean; helper?: string; maxCap?: number }
> = {
  openPlay: { label: 'Open play sessions / yr', isCount: true },
  events: { label: 'Club events / yr', isCount: true },
  courtHours: {
    label: 'Court hours booked / yr',
    isCount: true,
    helper: 'Court time is booked by the top-tier adult. Count each court booking once for the household.',
  },
  indoorPct: { label: '% indoor play', isCount: false, maxCap: 100 },
};

const TIER_NAMES: Record<Tier, string> = {
  daily: 'Daily',
  eagle: 'Eagle',
  golden: 'Golden',
  freedom: 'Freedom',
};

const RATE_FIELDS: Array<{ key: keyof UsageRates; label: string }> = [
  { key: 'opOut', label: 'OP Out' },
  { key: 'opIn', label: 'OP In' },
  { key: 'crOut', label: 'Ct Out' },
  { key: 'crIn', label: 'Ct In' },
  { key: 'evOut', label: 'Ev Out' },
  { key: 'evIn', label: 'Ev In' },
];

export interface FormCallbacks {
  onChange: () => void;
  onRun: () => void;
  onReset: () => void;
  onShare: () => void;
}

export interface FormController {
  render: () => void;
  validateAll: () => boolean;
  setRunning: (running: boolean) => void;
  showShareMessage: (msg: string) => void;
  showCorrelationError: (msg: string | null) => void;
}

export function createForm(
  root: HTMLElement,
  getState: () => AppState,
  setState: (next: AppState) => void,
  callbacks: FormCallbacks,
): FormController {
  let isRunning = false;
  let shareTimer: number | null = null;

  function render(): void {
    const state = getState();
    const peopleHtml = state.input
      .map((person, pIdx) => {
        const role = pIdx < 2 ? `Adult ${pIdx + 1}` : `Kid ${pIdx - 1}`;
        const rowsHtml = PARAMS.map((param) => {
          const meta = PARAM_META[param];
          const range = person[param];
          const wk = meta.isCount
            ? `<span class="weekly-hint" data-wk="${pIdx}-${param}">≈ ${(range.mode / 52).toFixed(1)}/wk</span>`
            : '';
          const helper = meta.helper
            ? `<p class="helper-note">${escapeHtml(meta.helper)}</p>`
            : '';
          return `
            <div class="param-row">
              <div class="param-label-bar">
                <span class="param-label">${escapeHtml(meta.label)}</span>
                ${wk}
              </div>
              ${helper}
              <div class="triple-grid">
                <div class="num-field">
                  <label for="in-${pIdx}-${param}-min">Least</label>
                  <input
                    id="in-${pIdx}-${param}-min"
                    class="num-input"
                    type="number"
                    inputmode="decimal"
                    step="any"
                    min="0"
                    ${meta.maxCap !== undefined ? `max="${meta.maxCap}"` : ''}
                    value="${range.min}"
                    data-testid="in-${pIdx}-${param}-min"
                    data-person="${pIdx}"
                    data-param="${param}"
                    data-bound="min"
                  />
                </div>
                <div class="num-field">
                  <label for="in-${pIdx}-${param}-mode">Likely</label>
                  <input
                    id="in-${pIdx}-${param}-mode"
                    class="num-input"
                    type="number"
                    inputmode="decimal"
                    step="any"
                    min="0"
                    ${meta.maxCap !== undefined ? `max="${meta.maxCap}"` : ''}
                    value="${range.mode}"
                    data-testid="in-${pIdx}-${param}-mode"
                    data-person="${pIdx}"
                    data-param="${param}"
                    data-bound="mode"
                  />
                </div>
                <div class="num-field">
                  <label for="in-${pIdx}-${param}-max">Most</label>
                  <input
                    id="in-${pIdx}-${param}-max"
                    class="num-input"
                    type="number"
                    inputmode="decimal"
                    step="any"
                    min="0"
                    ${meta.maxCap !== undefined ? `max="${meta.maxCap}"` : ''}
                    value="${range.max}"
                    data-testid="in-${pIdx}-${param}-max"
                    data-person="${pIdx}"
                    data-param="${param}"
                    data-bound="max"
                  />
                </div>
              </div>
              <p class="inline-error" data-testid="err-${pIdx}-${param}" hidden></p>
            </div>
          `;
        }).join('');

        return `
          <div class="person-card" data-testid="person-${pIdx}">
            <div class="person-header">
              <input
                class="person-name-input"
                type="text"
                aria-label="${role} name"
                value="${escapeHtml(person.name)}"
                data-person-name="${pIdx}"
              />
              <span class="person-role">${role}</span>
            </div>
            ${rowsHtml}
          </div>
        `;
      })
      .join('');

    const ratesRowsHtml = TIERS.map((tier) => {
      const r = state.pricing.rates[tier];
      const cells = RATE_FIELDS.map(
        (f) => `
          <td>
            <input
              class="num-input"
              type="number"
              inputmode="decimal"
              step="any"
              min="0"
              aria-label="${TIER_NAMES[tier]} ${f.label}"
              value="${r[f.key]}"
              data-rate-tier="${tier}"
              data-rate-field="${f.key}"
            />
          </td>
        `,
      ).join('');
      return `<tr><th>${TIER_NAMES[tier]}</th>${cells}</tr>`;
    }).join('');

    const indFeeInputs = TIERS.map(
      (tier) => `
        <div class="field-group">
          <label for="fee-ind-${tier}">${TIER_NAMES[tier]} ($/yr)</label>
          <input
            id="fee-ind-${tier}"
            class="num-input"
            type="number"
            inputmode="decimal"
            min="0"
            step="any"
            value="${state.pricing.individualFee[tier]}"
            data-ind-fee="${tier}"
          />
        </div>
      `,
    ).join('');

    const cplFeeInputs = PAID_TIERS.map(
      (tier) => `
        <div class="field-group">
          <label for="fee-cpl-${tier}">Couple ${TIER_NAMES[tier]} ($/yr)</label>
          <input
            id="fee-cpl-${tier}"
            class="num-input"
            type="number"
            inputmode="decimal"
            min="0"
            step="any"
            value="${state.pricing.coupleFee[tier]}"
            data-cpl-fee="${tier}"
          />
        </div>
      `,
    ).join('');

    root.innerHTML = `
      <div class="people-stack">
        ${peopleHtml}
      </div>

      <section class="panel" style="margin-top: 1rem;">
        <h2>Simulation settings</h2>
        <div class="settings-grid">
          <div class="field-group">
            <label for="sel-iterations">Simulated years</label>
            <select id="sel-iterations" class="select-input" data-testid="sel-iterations">
              <option value="1000" ${state.settings.iterations === 1000 ? 'selected' : ''}>1,000</option>
              <option value="5000" ${state.settings.iterations === 5000 ? 'selected' : ''}>5,000</option>
              <option value="10000" ${state.settings.iterations === 10000 ? 'selected' : ''}>10,000</option>
            </select>
          </div>
          <div class="field-group">
            <label for="in-seed">Random seed</label>
            <input
              id="in-seed"
              class="num-input"
              type="number"
              inputmode="numeric"
              step="1"
              value="${state.settings.seed}"
              data-testid="in-seed"
            />
          </div>
        </div>

        <div class="slider-group">
          <div class="slider-header">
            <label for="rng-rho-adults">Adult ↔ Adult correlation</label>
            <span class="slider-val" data-slider-val="rhoAdults">${state.settings.rhoAdults.toFixed(2)}</span>
          </div>
          <input
            id="rng-rho-adults"
            class="range-slider"
            type="range"
            min="0"
            max="1"
            step="0.05"
            value="${state.settings.rhoAdults}"
            data-testid="rng-rho-adults"
          />
        </div>

        <div class="slider-group">
          <div class="slider-header">
            <label for="rng-rho-kids">Kid ↔ Kid correlation</label>
            <span class="slider-val" data-slider-val="rhoKids">${state.settings.rhoKids.toFixed(2)}</span>
          </div>
          <input
            id="rng-rho-kids"
            class="range-slider"
            type="range"
            min="0"
            max="1"
            step="0.05"
            value="${state.settings.rhoKids}"
            data-testid="rng-rho-kids"
          />
        </div>

        <div class="slider-group">
          <div class="slider-header">
            <label for="rng-rho-adultkid">Adult ↔ Kid correlation</label>
            <span class="slider-val" data-slider-val="rhoAdultKid">${state.settings.rhoAdultKid.toFixed(2)}</span>
          </div>
          <input
            id="rng-rho-adultkid"
            class="range-slider"
            type="range"
            min="0"
            max="1"
            step="0.05"
            value="${state.settings.rhoAdultKid}"
            data-testid="rng-rho-adultkid"
          />
        </div>

        <label class="checkbox-row">
          <input
            type="checkbox"
            data-testid="chk-kids-with-parent"
            ${state.settings.kidsOnlyWithParent ? 'checked' : ''}
          />
          <span>Kids only play with a parent (cap each kid's counts at higher adult)</span>
        </label>

        <label class="checkbox-row">
          <input
            type="checkbox"
            data-testid="chk-gopb-keep"
            ${state.pricing.gopb.keep ? 'checked' : ''}
          />
          <span>I'll keep my GOPB family membership (<span data-lbl-gopb-fee>$${state.pricing.gopb.familyFee}</span>) regardless</span>
        </label>

        <div class="error-banner" data-testid="err-correlation" hidden></div>
      </section>

      <details class="panel" data-testid="adv-pricing" style="margin-top: 1rem;">
        <summary>Advanced pricing</summary>
        <div class="details-body">
          <div class="adv-subhead">Per-use rates (USD)</div>
          <div class="table-wrap">
            <table class="pricing-edit-table">
              <thead>
                <tr>
                  <th>Tier</th>
                  ${RATE_FIELDS.map((f) => `<th>${f.label}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${ratesRowsHtml}
              </tbody>
            </table>
          </div>

          <div class="adv-subhead">Individual annual fees</div>
          <div class="adv-grid">${indFeeInputs}</div>

          <div class="adv-subhead">Couple annual fees</div>
          <div class="adv-grid">${cplFeeInputs}</div>

          <div class="adv-subhead">Kid annual fees</div>
          <div class="adv-grid">
            <div class="field-group">
              <label for="fee-kid-eagle">Eagle add-on ($/yr)</label>
              <input id="fee-kid-eagle" class="num-input" type="number" inputmode="decimal" min="0" step="any" value="${state.pricing.kidFee.eagleAddOn}" data-kid-fee="eagleAddOn" />
            </div>
            <div class="field-group">
              <label for="fee-kid-golden">Golden add-on ($/yr)</label>
              <input id="fee-kid-golden" class="num-input" type="number" inputmode="decimal" min="0" step="any" value="${state.pricing.kidFee.goldenAddOn}" data-kid-fee="goldenAddOn" />
            </div>
            <div class="field-group">
              <label for="fee-kid-junior">Junior standalone ($/yr)</label>
              <input id="fee-kid-junior" class="num-input" type="number" inputmode="decimal" min="0" step="any" value="${state.pricing.kidFee.junior}" data-kid-fee="junior" />
            </div>
          </div>

          <div class="adv-subhead">GOPB & add-on rules</div>
          <div class="adv-grid">
            <div class="field-group">
              <label for="gopb-fee">GOPB family fee ($/yr)</label>
              <input id="gopb-fee" class="num-input" type="number" inputmode="decimal" min="0" step="any" value="${state.pricing.gopb.familyFee}" data-gopb-field="familyFee" />
            </div>
            <div class="field-group">
              <label for="gopb-disc">GOPB Daily discount ($)</label>
              <input id="gopb-disc" class="num-input" type="number" inputmode="decimal" min="0" step="any" value="${state.pricing.gopb.dailyDiscount}" data-gopb-field="dailyDiscount" />
            </div>
          </div>

          <div class="field-group" style="margin-top: 0.65rem;">
            <label for="sel-gopb-covered">GOPB waived when</label>
            <select id="sel-gopb-covered" class="select-input" data-testid="sel-gopb-covered">
              <option value="allPaidAdults" ${state.pricing.gopb.coveredRule === 'allPaidAdults' ? 'selected' : ''}>Both adults are on paid KBPP plans</option>
              <option value="anyPaidAdult" ${state.pricing.gopb.coveredRule === 'anyPaidAdult' ? 'selected' : ''}>At least one adult is on a paid KBPP plan</option>
            </select>
          </div>

          <label class="checkbox-row">
            <input
              type="checkbox"
              data-testid="chk-freedom-golden-addon"
              ${state.pricing.freedomAllowsGoldenAddOn ? 'checked' : ''}
            />
            <span>Allow Golden kid add-on (<span data-lbl-golden-addon>$${state.pricing.kidFee.goldenAddOn}</span>) with Freedom adult</span>
          </label>

          <button type="button" class="btn btn-secondary btn-small" data-testid="btn-reset-pricing">
            Reset to site prices
          </button>
        </div>
      </details>

      <div class="action-bar">
        <button type="button" class="btn btn-primary" data-testid="btn-run">Run simulation</button>
        <button type="button" class="btn btn-secondary" data-testid="btn-reset">Reset</button>
        <button type="button" class="btn btn-secondary" data-testid="btn-share">Share</button>
        <p class="share-toast" data-share-toast hidden></p>
      </div>
    `;

    bindEvents();
    validateAll();
  }

  function validateAll(): boolean {
    const state = getState();
    let valid = true;

    for (let p = 0; p < 4; p++) {
      for (const param of PARAMS) {
        const meta = PARAM_META[param];
        const minEl = root.querySelector<HTMLInputElement>(`[data-testid="in-${p}-${param}-min"]`);
        const modeEl = root.querySelector<HTMLInputElement>(`[data-testid="in-${p}-${param}-mode"]`);
        const maxEl = root.querySelector<HTMLInputElement>(`[data-testid="in-${p}-${param}-max"]`);
        const errEl = root.querySelector<HTMLElement>(`[data-testid="err-${p}-${param}"]`);
        if (!minEl || !modeEl || !maxEl || !errEl) continue;

        const minVal = Number(minEl.value);
        const modeVal = Number(modeEl.value);
        const maxVal = Number(maxEl.value);

        let err: string | null = null;
        if (
          minEl.value.trim() === '' ||
          modeEl.value.trim() === '' ||
          maxEl.value.trim() === '' ||
          !Number.isFinite(minVal) ||
          !Number.isFinite(modeVal) ||
          !Number.isFinite(maxVal)
        ) {
          err = 'Enter valid numbers for Least, Likely, and Most.';
        } else if (minVal < 0 || modeVal < 0 || maxVal < 0) {
          err = 'Values must be 0 or greater.';
        } else if (minVal > modeVal || modeVal > maxVal) {
          err = 'Must satisfy Least ≤ Likely ≤ Most.';
        } else if (meta.maxCap !== undefined && maxVal > meta.maxCap) {
          err = `Must be at most ${meta.maxCap}%.`;
        }

        const hasErr = err !== null;
        minEl.classList.toggle('invalid', hasErr);
        modeEl.classList.toggle('invalid', hasErr);
        maxEl.classList.toggle('invalid', hasErr);
        errEl.hidden = !hasErr;
        errEl.textContent = err ?? '';

        if (hasErr) {
          valid = false;
        }
      }
    }

    const L = cholesky(correlationMatrix(state.settings));
    if (!L) {
      showCorrelationError(
        'Correlation settings are inconsistent (matrix is not positive semi-definite). Lower Adult↔Kid or raise Adult↔Adult / Kid↔Kid.',
      );
      valid = false;
    } else {
      showCorrelationError(null);
    }

    const runBtn = root.querySelector<HTMLButtonElement>('[data-testid="btn-run"]');
    if (runBtn) {
      runBtn.disabled = !valid || isRunning;
    }

    return valid;
  }

  function showCorrelationError(msg: string | null): void {
    const banner = root.querySelector<HTMLElement>('[data-testid="err-correlation"]');
    if (!banner) return;
    banner.hidden = msg === null;
    banner.textContent = msg ?? '';
  }

  function setRunning(running: boolean): void {
    isRunning = running;
    const runBtn = root.querySelector<HTMLButtonElement>('[data-testid="btn-run"]');
    if (runBtn) {
      runBtn.textContent = running ? 'Running…' : 'Run simulation';
      runBtn.disabled = running || !validateAll();
    }
  }

  function showShareMessage(msg: string): void {
    const toast = root.querySelector<HTMLElement>('[data-share-toast]');
    if (!toast) return;
    toast.textContent = msg;
    toast.hidden = false;
    if (shareTimer !== null) {
      window.clearTimeout(shareTimer);
    }
    shareTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, 3000);
  }

  function bindEvents(): void {
    // Person names
    root.querySelectorAll<HTMLInputElement>('[data-person-name]').forEach((el) => {
      el.addEventListener('input', () => {
        const idx = Number(el.dataset.personName);
        const state = getState();
        state.input[idx]!.name = el.value.trim() || (idx < 2 ? `Adult ${idx + 1}` : `Kid ${idx - 1}`);
        callbacks.onChange();
      });
    });

    // Person range inputs
    root.querySelectorAll<HTMLInputElement>('input[data-person][data-param][data-bound]').forEach((el) => {
      el.addEventListener('input', () => {
        const pIdx = Number(el.dataset.person);
        const param = el.dataset.param as ParamKey;
        const bound = el.dataset.bound as 'min' | 'mode' | 'max';

        if (bound === 'mode' && PARAM_META[param].isCount) {
          const val = Number(el.value);
          if (el.value.trim() !== '' && Number.isFinite(val)) {
            const wk = root.querySelector<HTMLElement>(`[data-wk="${pIdx}-${param}"]`);
            if (wk) {
              wk.textContent = `≈ ${(Math.max(0, val) / 52).toFixed(1)}/wk`;
            }
          }
        }

        const minEl = root.querySelector<HTMLInputElement>(`[data-testid="in-${pIdx}-${param}-min"]`);
        const modeEl = root.querySelector<HTMLInputElement>(`[data-testid="in-${pIdx}-${param}-mode"]`);
        const maxEl = root.querySelector<HTMLInputElement>(`[data-testid="in-${pIdx}-${param}-max"]`);
        const allValid = validateAll();

        // Only commit row values into state when this row is valid so state never becomes unserializable.
        if (minEl && modeEl && maxEl) {
          const minV = Number(minEl.value);
          const modeV = Number(modeEl.value);
          const maxV = Number(maxEl.value);
          const cap = PARAM_META[param].maxCap;
          const rowOk =
            minEl.value.trim() !== '' &&
            modeEl.value.trim() !== '' &&
            maxEl.value.trim() !== '' &&
            Number.isFinite(minV) &&
            Number.isFinite(modeV) &&
            Number.isFinite(maxV) &&
            minV >= 0 &&
            minV <= modeV &&
            modeV <= maxV &&
            (cap === undefined || maxV <= cap);
          if (rowOk) {
            const state = getState();
            state.input[pIdx]![param] = { min: minV, mode: modeV, max: maxV };
          }
        }

        if (allValid) {
          callbacks.onChange();
        }
      });
    });

    // Iterations & seed
    const selIter = root.querySelector<HTMLSelectElement>('[data-testid="sel-iterations"]');
    selIter?.addEventListener('change', () => {
      const state = getState();
      state.settings.iterations = Number(selIter.value);
      callbacks.onChange();
    });

    const inSeed = root.querySelector<HTMLInputElement>('[data-testid="in-seed"]');
    inSeed?.addEventListener('input', () => {
      if (inSeed.value.trim() === '') return;
      const val = Number(inSeed.value);
      if (Number.isFinite(val)) {
        const state = getState();
        state.settings.seed = Math.trunc(val);
        callbacks.onChange();
      }
    });

    // Correlation sliders
    const sliderBindings: Array<[string, 'rhoAdults' | 'rhoKids' | 'rhoAdultKid']> = [
      ['rng-rho-adults', 'rhoAdults'],
      ['rng-rho-kids', 'rhoKids'],
      ['rng-rho-adultkid', 'rhoAdultKid'],
    ];
    for (const [testId, key] of sliderBindings) {
      const el = root.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
      el?.addEventListener('input', () => {
        const val = Number(el.value);
        const state = getState();
        state.settings[key] = val;
        const readout = root.querySelector<HTMLElement>(`[data-slider-val="${key}"]`);
        if (readout) readout.textContent = val.toFixed(2);
        if (validateAll()) {
          callbacks.onChange();
        }
      });
    }

    // Checkboxes
    const chkKids = root.querySelector<HTMLInputElement>('[data-testid="chk-kids-with-parent"]');
    chkKids?.addEventListener('change', () => {
      const state = getState();
      state.settings.kidsOnlyWithParent = chkKids.checked;
      callbacks.onChange();
    });

    const chkGopb = root.querySelector<HTMLInputElement>('[data-testid="chk-gopb-keep"]');
    chkGopb?.addEventListener('change', () => {
      const state = getState();
      state.pricing.gopb.keep = chkGopb.checked;
      callbacks.onChange();
    });

    // Advanced pricing inputs
    root.querySelectorAll<HTMLInputElement>('[data-rate-tier][data-rate-field]').forEach((el) => {
      el.addEventListener('input', () => {
        if (el.value.trim() === '') return;
        const tier = el.dataset.rateTier as Tier;
        const field = el.dataset.rateField as keyof UsageRates;
        const val = Number(el.value);
        if (Number.isFinite(val) && val >= 0) {
          getState().pricing.rates[tier][field] = val;
          callbacks.onChange();
        }
      });
    });

    root.querySelectorAll<HTMLInputElement>('[data-ind-fee]').forEach((el) => {
      el.addEventListener('input', () => {
        if (el.value.trim() === '') return;
        const tier = el.dataset.indFee as Tier;
        const val = Number(el.value);
        if (Number.isFinite(val) && val >= 0) {
          getState().pricing.individualFee[tier] = val;
          callbacks.onChange();
        }
      });
    });

    root.querySelectorAll<HTMLInputElement>('[data-cpl-fee]').forEach((el) => {
      el.addEventListener('input', () => {
        if (el.value.trim() === '') return;
        const tier = el.dataset.cplFee as 'eagle' | 'golden' | 'freedom';
        const val = Number(el.value);
        if (Number.isFinite(val) && val >= 0) {
          getState().pricing.coupleFee[tier] = val;
          callbacks.onChange();
        }
      });
    });

    root.querySelectorAll<HTMLInputElement>('[data-kid-fee]').forEach((el) => {
      el.addEventListener('input', () => {
        if (el.value.trim() === '') return;
        const field = el.dataset.kidFee as 'eagleAddOn' | 'goldenAddOn' | 'junior';
        const val = Number(el.value);
        if (Number.isFinite(val) && val >= 0) {
          getState().pricing.kidFee[field] = val;
          if (field === 'goldenAddOn') {
            const lbl = root.querySelector<HTMLElement>('[data-lbl-golden-addon]');
            if (lbl) lbl.textContent = `$${val}`;
          }
          callbacks.onChange();
        }
      });
    });

    root.querySelectorAll<HTMLInputElement>('[data-gopb-field]').forEach((el) => {
      el.addEventListener('input', () => {
        if (el.value.trim() === '') return;
        const field = el.dataset.gopbField as 'familyFee' | 'dailyDiscount';
        const val = Number(el.value);
        if (Number.isFinite(val) && val >= 0) {
          getState().pricing.gopb[field] = val;
          if (field === 'familyFee') {
            const lbl = root.querySelector<HTMLElement>('[data-lbl-gopb-fee]');
            if (lbl) lbl.textContent = `$${val}`;
          }
          callbacks.onChange();
        }
      });
    });

    const selCovered = root.querySelector<HTMLSelectElement>('[data-testid="sel-gopb-covered"]');
    selCovered?.addEventListener('change', () => {
      getState().pricing.gopb.coveredRule = selCovered.value as 'allPaidAdults' | 'anyPaidAdult';
      callbacks.onChange();
    });

    const chkFreedomAddon = root.querySelector<HTMLInputElement>('[data-testid="chk-freedom-golden-addon"]');
    chkFreedomAddon?.addEventListener('change', () => {
      getState().pricing.freedomAllowsGoldenAddOn = chkFreedomAddon.checked;
      callbacks.onChange();
    });

    const btnResetPricing = root.querySelector<HTMLButtonElement>('[data-testid="btn-reset-pricing"]');
    btnResetPricing?.addEventListener('click', () => {
      const state = getState();
      const wasOpen = root.querySelector<HTMLDetailsElement>('[data-testid="adv-pricing"]')?.open ?? false;
      state.pricing = clonePricing(DEFAULT_PRICING);
      callbacks.onChange();
      render();
      const det = root.querySelector<HTMLDetailsElement>('[data-testid="adv-pricing"]');
      if (det) det.open = wasOpen;
    });

    // Main action buttons
    root.querySelector<HTMLButtonElement>('[data-testid="btn-run"]')?.addEventListener('click', () => {
      if (validateAll()) {
        callbacks.onRun();
      }
    });

    root.querySelector<HTMLButtonElement>('[data-testid="btn-reset"]')?.addEventListener('click', () => {
      setState(defaultState());
      render();
      callbacks.onReset();
    });

    root.querySelector<HTMLButtonElement>('[data-testid="btn-share"]')?.addEventListener('click', () => {
      callbacks.onShare();
    });
  }

  return {
    render,
    validateAll,
    setRunning,
    showShareMessage,
    showCorrelationError,
  };
}
