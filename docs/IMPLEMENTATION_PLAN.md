# KBPP Membership Analyzer: Implementation Plan

A lightweight static web tool. It runs a Monte Carlo simulation of a family's pickleball year at KickingBird PicklePlaza (KBPP), prices every simulated year against every valid household plan combination, and reports which combination is cheapest most often, along with the analysis behind it.

> [!IMPORTANT]
> **Implementation spec:** Follow the interfaces, formulas, defaults, and test IDs below. If a minor detail is ambiguous, pick the simplest option consistent with this doc and leave a `// ASSUMPTION:` comment. Keep dependencies strictly to those listed in §9.

---

## 1. Decisions (finalized from user Q&A)

| # | Topic | Decision |
|---|---|---|
| D1 | Court hours | A court is charged a **full court fee per hour**. **The top-tier adult in the household books every court.** All household court hours are priced at that adult's tier rate |
| D2 | Plan search | Enumerate every valid household combination: couple plans, mixed individual adult tiers, and each kid's own option |
| D3 | Kid add-on eligibility | The **$50 Eagle add-on** is allowed whenever **at least one adult is on any paid tier** (`eagle`, `golden`, or `freedom`). The **$100 Golden add-on** is allowed when at least one adult is on `golden` or `freedom` (controlled by `freedomAllowsGoldenAddOn`, default `true`). Kids pay the add-on's tier rates |
| D4 | Early Bird | **Ignored.** Standard pricing only |
| D5 | Rate conflict | Use the Join page rates (Golden court $4/hr outdoor and indoor). All rates are editable in an "Advanced pricing" panel |
| D6 | Input units | Per **year**, with a "≈ N/wk" hint (`mode ÷ 52`) |
| D7 | Correlation | Gaussian copula with separate Adult↔Adult, Kid↔Kid, and Adult↔Kid correlations |
| D8 | Kids play only with a parent | **On by default.** Each kid's count for an activity is capped at the higher of the two adults' counts |
| D9 | GOPB | The user holds an **$80/yr GOPB family membership** and will keep it. By default (`coveredRule: 'allPaidAdults'`), **both adults must be on paid KBPP plans** to waive the $80 family fee; otherwise the $80 is paid separately (an `'anyPaidAdult'` option is available in Advanced pricing). GOPB members on Daily get **$2 off** each club event and each court-hour booking (never open play) |
| D10 | Hosting | New **public** GitHub repo `mattbat/kbpp-analysis`, GitHub Actions CI, served at `https://mattbat.com/kbpp-analysis/` (`mattbat.com` is the custom domain of `mattbat.github.io`, so project pages are served there automatically). Build, test, create/push repo, and enable GitHub Pages in one go once build is approved |
| D11 | Stack | Vite + **vanilla TypeScript** (strict) + Chart.js. Vitest + fast-check for unit and property tests, Playwright for E2E. No React, no PWA, no ESLint (keep it light) |

---

## 2. Pricing source data (defaults; all editable in the UI)

Source: `kickingbirdpickleplaza.com/join`, as of 2026-12-07. Show this note in the UI footer.

### 2.1 Per-use rates by tier (USD)

| Tier | opOut | opIn | crOut (court/hr) | crIn (court/hr) | evOut | evIn |
|---|---|---|---|---|---|---|
| daily | 5 | 10 | 10 | 20 | 10 | 15 |
| eagle | 0 | 5 | 4 | 8 | 3 | 5 |
| golden | 0 | 0 | 4 | 4 | 3 | 3 |
| freedom | 0 | 0 | 0 | 0 | 0 | 0 |

`op` = open play session, `cr` = court reservation (per court per hour), `ev` = club event.

### 2.2 Fees

- **Individual annual fee:** daily `0`, eagle `420`, golden `720`, freedom `960`
- **Couple annual fee:** eagle `815`, golden `1390`, freedom `1845`
- **Kid options (each kid, ages 18 and under):**

| KidOption | Fee | Rates used | Eligible when |
|---|---|---|---|
| `daily` | 0 | daily | always |
| `eagleAddOn` | 50 | eagle | at least one adult tier is `eagle`, `golden`, or `freedom` (D3) |
| `goldenAddOn` | 100 | golden | at least one adult tier is `golden`, or `freedom` when `freedomAllowsGoldenAddOn` is `true` (D3) |
| `junior` | 300 | golden | always (standalone membership) |

### 2.3 GOPB (Greater OKC Pickleball club)

- `gopb.keep` (default **`true`**): the household keeps its GOPB family membership no matter which plan it picks.
- `gopb.familyFee` = `80`
- `gopb.dailyDiscount` = `2`
- `gopb.coveredRule` (default **`'allPaidAdults'`**): GOPB family membership counts as covered by KBPP only when **both** adults have tier ≠ `daily`. The alternative `'anyPaidAdult'` treats GOPB as covered when at least one adult has tier ≠ `daily`. Expose it as a select in Advanced pricing.

**Rules**
1. `covered = coveredRule === 'allPaidAdults' ? (a1 !== 'daily' && a2 !== 'daily') : (a1 !== 'daily' || a2 !== 'daily')`
2. If `covered`: `gopbPaid = 0`, `gopbMember = true`.
3. Else if `keep`: `gopbPaid = familyFee`, `gopbMember = true`.
4. Else (not covered, not keeping): enumerate **two variants** of the combo, one with `gopbPaid = familyFee, gopbMember = true` and one with `gopbPaid = 0, gopbMember = false`.
5. The Daily discount applies only when `gopbMember` is `true`. It applies (a) to each club event bought by a person whose rate tier is `daily`, and (b) to each court-hour when the **booker tier** is `daily`. It never applies to open play. Discounted prices are floored at 0: `Math.max(0, rate - discount)`.

---

## 3. Cost model (pure functions in `src/pricing.ts`)

### 3.1 Types

```ts
export type Tier = 'daily' | 'eagle' | 'golden' | 'freedom';
export const TIER_RANK: Record<Tier, number> = { daily: 0, eagle: 1, golden: 2, freedom: 3 };
export type PaidTier = Exclude<Tier, 'daily'>;

export interface UsageRates {
  opOut: number; opIn: number;
  crOut: number; crIn: number;
  evOut: number; evIn: number;
}

export interface PricingConfig {
  rates: Record<Tier, UsageRates>;
  individualFee: Record<Tier, number>;
  coupleFee: Record<PaidTier, number>;
  kidFee: { eagleAddOn: number; goldenAddOn: number; junior: number };
  gopb: {
    keep: boolean;
    familyFee: number;
    dailyDiscount: number;
    coveredRule: 'allPaidAdults' | 'anyPaidAdult';
  };
  freedomAllowsGoldenAddOn: boolean; // default true (D3)
}
export const DEFAULT_PRICING: PricingConfig; // values from §2

export type KidOption = 'daily' | 'eagleAddOn' | 'goldenAddOn' | 'junior';
export const KID_RATE_TIER: Record<KidOption, Tier> = {
  daily: 'daily',
  eagleAddOn: 'eagle',
  goldenAddOn: 'golden',
  junior: 'golden',
};

export interface AdultSetup {
  kind: 'couple' | 'individual';
  tiers: [Tier, Tier]; // [Adult1, Adult2]
}

export interface Combo {
  id: string;          // e.g. "couple-golden|k1-goldenAddOn|k2-daily|gopb-0"
  label: string;       // e.g. "Couple Golden Eagle · Kid 1: Golden add-on · Kid 2: Daily"
  adults: AdultSetup;
  kids: [KidOption, KidOption];
  gopbPaid: number;    // 0 or familyFee
  gopbMember: boolean;
  fixedCost: number;   // adult fee(s) + kid fees + gopbPaid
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
```

### 3.2 Functions

```ts
export function enumerateAdultSetups(): AdultSetup[];
export function enumerateCombos(cfg: PricingConfig): Combo[];
export function splitIndoor(n: number, indoorPct: number): { inside: number; outside: number };
export function priceYear(combo: Combo, year: HouseholdYear, cfg: PricingConfig): YearCost;
```

**`enumerateAdultSetups`** returns exactly **16** setups in this order:
1. Couples: `couple` with tiers `[t, t]` for `t` in `eagle`, `golden`, `freedom` (3).
2. Individuals: every ordered pair `(t1, t2)` from `[daily, eagle, golden, freedom]²`, **excluding** `(eagle, eagle)`, `(golden, golden)`, and `(freedom, freedom)`, because the couple rate always beats two same-tier individual fees. That leaves 13, including `(daily, daily)`.

**`enumerateCombos`**: for each adult setup, compute the eligible `KidOption`s (§2.2, in the order `daily`, `eagleAddOn`, `goldenAddOn`, `junior`). Take every ordered pair `(kid1, kid2)` from that list, then apply the GOPB rules (§2.3), which may produce 2 variants.
- **Fixed cost:**
  - `couple` → `coupleFee[t]`; `individual` → `individualFee[t1] + individualFee[t2]`
  - plus kid fees (`daily` 0, `eagleAddOn` 50, `goldenAddOn` 100, `junior` 300)
  - plus `gopbPaid`
- **`id` format:** `${adults.kind === 'couple' ? `couple-${t}` : `ind-${t1}-${t2}`}|k1-${kid1}|k2-${kid2}|gopb-${gopbPaid}${!gopbMember ? '-none' : ''}`
- **`label` format:**
  - Adults: `Couple ${TierLabel}` or `A1 ${TierLabel1} + A2 ${TierLabel2}` (with `Daily`, `Eagle`, `Golden Eagle`, `Freedom Eagle`; for `(daily, daily)`, `Daily (both adults)`).
  - Kids: if `kid1 === kid2`, `Kids: ${KidLabel} ×2`; else `Kid 1: ${KidLabel1} · Kid 2: ${KidLabel2}` (`Daily`, `Eagle add-on`, `Golden add-on`, `Junior`).
  - GOPB suffix: append ` · +GOPB ($${gopbPaid})` when `gopbPaid > 0`, or ` · No GOPB` when `!gopbMember`.
- **Expected counts (unit-tested):**
  - `gopb.keep = true` (either `coveredRule`) → **223 combos**
  - `gopb.keep = false, coveredRule = 'allPaidAdults'` → **309 combos** (86 uncovered combos get 2 variants)
  - `gopb.keep = false, coveredRule = 'anyPaidAdult'` → **227 combos** (only `daily,daily`'s 4 combos are uncovered)
  - Full breakdown is in the Appendix.

**`splitIndoor(n, pct)`**: `inside = Math.round(n * pct / 100)`, `outside = n - inside`.

**`priceYear`**:
```
bookerTier = adult tier with max TIER_RANK (D1)
disc(tier) = (tier === 'daily' && combo.gopbMember) ? cfg.gopb.dailyDiscount : 0
personTier = [a1, a2, KID_RATE_TIER[kid1], KID_RATE_TIER[kid2]]

for each person i:
  r = cfg.rates[personTier[i]]
  op = splitIndoor(year[i].openPlay, year[i].indoorPct)
  ev = splitIndoor(year[i].events,   year[i].indoorPct)
  usage_i = op.outside * r.opOut + op.inside * r.opIn
          + ev.outside * max(0, r.evOut - disc(personTier[i]))
          + ev.inside  * max(0, r.evIn  - disc(personTier[i]))

court:
  for each person i:
    ct = splitIndoor(year[i].courtHours, year[i].indoorPct)
    sum outside → hOut, inside → hIn
  rb = cfg.rates[bookerTier]
  court = hOut * max(0, rb.crOut - disc(bookerTier))
        + hIn  * max(0, rb.crIn  - disc(bookerTier))

total = combo.fixedCost + Σ usage_i + court
```

### 3.3 Hand-verified worked example (must be a unit test)

Year:

| Person | openPlay | events | courtHours | indoorPct |
|---|---|---|---|---|
| A1 | 100 | 10 | 20 | 50 |
| A2 | 80 | 10 | 0 | 50 |
| K1 | 20 | 0 | 0 | 50 |
| K2 | 20 | 0 | 0 | 50 |

Expected totals with `DEFAULT_PRICING` (`keep = true`, `coveredRule = 'allPaidAdults'`):

| Combo | Total | Working |
|---|---|---|
| Couple Eagle + K1/K2 eagleAddOn | **1665** | fees 815+100; GOPB 0; op 250+200+50+50; ev 40+40; court 10×4+10×8 = 120 |
| Couple Golden + K1/K2 goldenAddOn | **1730** | fees 1390+200; GOPB 0; op 0; ev 30+30; court 80 |
| Couple Golden + K1/K2 eagleAddOn | **1730** | fees 1390+100; GOPB 0; op 0+0+50+50; ev 30+30; court 80 |
| Couple Freedom + K1/K2 goldenAddOn | **2045** | fees 1845+200; GOPB 0; kids have no events or courts |
| Individual (golden, eagle) + K1/K2 goldenAddOn | **1690** | fees 720+420+200; GOPB 0; A2 op 200; ev 30+40; court (golden booker) 80 |
| Individual (golden, daily) + K1/K2 eagleAddOn | **1815** | fees 720+0+100 + GOPB 80 (`allPaidAdults`); A1 ev 30; A2 op 600 + ev (8/13) 105; K1/K2 op 50+50; court (golden booker) 80 |
| Individual (daily, daily) + K1/K2 daily | **2200** | GOPB 80; op 750+600+150+150; ev (8/13 discounted) 105+105; court 10×8+10×18 = 260 |

Also assert:
- The cheapest of all **223** combos for this year is **Couple Eagle + eagleAddOn ×2 at $1665**.
- Switching `coveredRule` to `'anyPaidAdult'` drops `Individual (golden, daily) + K1/K2 eagleAddOn` by $80 to **$1735**.

---

## 4. Simulation (`src/random.ts`, `src/pert.ts`, `src/simulate.ts`)

### 4.1 Inputs

```ts
export interface Range { min: number; mode: number; max: number } // "least / likely / most"
export interface PersonInput {
  name: string;
  openPlay: Range;
  events: Range;
  courtHours: Range;
  indoorPct: Range;
}
export type HouseholdInput = [PersonInput, PersonInput, PersonInput, PersonInput]; // A1, A2, K1, K2
export interface SimSettings {
  iterations: number;          // 1000 | 5000 | 10000, default 10000
  seed: number;                // default 12345
  rhoAdults: number;           // default 0.8
  rhoKids: number;             // default 0.8
  rhoAdultKid: number;         // default 0.5
  kidsOnlyWithParent: boolean; // default true (D8)
}
export const PARAMS = ['openPlay', 'events', 'courtHours', 'indoorPct'] as const;
```

### 4.2 `random.ts`
- `mulberry32(seed: number): () => number`, a uniform in `[0, 1)`.
- `normalPair(rng)`: Box–Muller. Guard against `u1 = 0` by using `1 - rng()`.
- `cholesky(m: number[][]): number[][] | null` (lower triangular, positive semi-definite tolerant):
  - For diagonal pivot `d = m[i][i] - Σ_{k<i} L[i][k]^2`:
    - If `d < -1e-9`: return `null` (not positive semi-definite — inconsistent correlation settings).
    - If `d <= 1e-12`: set `L[i][i] = 0` and `L[j][i] = 0` for all `j > i` (handles perfect correlation `ρ = 1.0` cleanly).
    - Else: `L[i][i] = Math.sqrt(d)` and compute off-diagonals normally.
- `normCdf(z)`: Φ via an erf approximation (Abramowitz & Stegun 7.1.26).
- `correlationMatrix(s: SimSettings)`: a 4×4 matrix with persons ordered `[A1, A2, K1, K2]`:
  ```
  [1,   ra,  rak, rak]
  [ra,  1,   rak, rak]
  [rak, rak, 1,   rk ]
  [rak, rak, rk,  1  ]
  ```

### 4.3 `pert.ts`
- `pertParams(a, m, b)` → `{ alpha: 1 + 4*(m-a)/(b-a), beta: 1 + 4*(b-m)/(b-a), mean: (a+4*m+b)/6, sd: Math.sqrt((alpha*beta) / ((alpha+beta)**2 * (alpha+beta+1))) * (b - a) }`. Degenerate case (`a === b`): return `{ alpha: 1, beta: 1, mean: a, sd: 0 }` and treat the input as a constant.
- `logGamma(x)` (Lanczos), `betaInc(x, a, b)`: the regularized incomplete beta `I_x(a, b)` via the continued fraction (Numerical Recipes `betacf`, modified Lentz, eps `1e-12`, max 300 iterations).
- `makePertSampler(range: Range): (u: number) => number`: the inverse CDF via a lookup table.
  - If `a === b`, return `() => a`.
  - Tabulate `F(x) = betaInc(x, α, β)` at 2001 evenly spaced `x` in `[0, 1]`.
  - For a given `u`: if `u <= 0`, return `a`; if `u >= 1`, return `b`. Otherwise binary-search the table, linearly interpolate `x`, and return `a + x * (b - a)`.

### 4.4 `simulate.ts`

```ts
export interface SimResult {
  combos: Combo[];
  iterations: number;
  costs: Float32Array;          // length iterations * combos.length, row-major [iter][combo]
  bestIndex: Int32Array;        // cheapest combo index for each iteration
  bestCost: Float64Array;
  sampleYears: HouseholdYear[]; // first 25 iterations only (for "show your work")
}
export function simulate(input: HouseholdInput, s: SimSettings, cfg: PricingConfig): SimResult;
export function sampleYear(
  samplers: ReadonlyArray<ReadonlyArray<(u: number) => number>>,
  L: number[][],
  rng: () => number,
  kidsOnlyWithParent: boolean,
): HouseholdYear; // exported so it can be tested and replayed
```

Algorithm:
1. `L = cholesky(correlationMatrix(s))`. If `null`, throw `Error('Correlation settings are inconsistent')` (the UI shows this message).
2. Build 16 samplers (4 persons × 4 params) once.
3. For each iteration and each param `p`: draw 4 iid standard normals `ε`, set `z = L · ε`, `u_i = normCdf(z_i)`, `value_i = sampler[i][p](u_i)`. Round counts (`openPlay`, `events`, `courtHours`) with `Math.round`. Keep `indoorPct` continuous, clamped to `[0, 100]`.
4. If `kidsOnlyWithParent`: for each kid and each count param (`openPlay`, `events`, `courtHours`), `kid = Math.min(kid, Math.max(A1, A2))`. Do not cap `indoorPct`.
5. Price every combo (mathematically identical to `priceYear`; may cache per-person `(tier, gopbMember)` usage and per-booker court cost per iteration for speed, verified against `priceYear` in unit tests). Write costs and track the minimum. **Tie-break:** lower `fixedCost` wins, then lower enumeration index.
6. Deterministic for a given seed and inputs. 10,000 iterations × 223–309 combos must finish in well under 1.5 s in a browser. No Web Worker required.

---

## 5. Analysis (`src/analysis.ts`)

```ts
export interface ComboStats {
  index: number;
  winShare: number;
  winSE: number;      // sqrt(p * (1 - p) / N)
  mean: number;
  median: number;
  p10: number;
  p90: number;
  meanRegret: number; // mean over iterations of (cost - bestCost)
}
export interface Analysis {
  stats: ComboStats[];       // every combo, sorted by winShare desc, then mean asc
  recommendedIndex: number;  // highest winShare (stats[0].index)
  lowestMeanIndex: number;
  lowestRegretIndex: number;
  optimal: { mean: number; p10: number; median: number; p90: number }; // of bestCost
}
export interface PersonBreakdown {
  fixedAdults: number;
  fixedKids: number;
  gopb: number;
  perPersonUsage: [number, number, number, number];
  court: number;
  total: number;
}
export function percentile(sorted: ArrayLike<number>, q: number): number; // linear interpolation (type 7)
export function analyze(r: SimResult): Analysis;
export function meanBreakdown(
  combo: Combo,
  input: HouseholdInput,
  s: SimSettings,
  cfg: PricingConfig,
): PersonBreakdown;
export function histogram(values: ArrayLike<number>, bins: number, min: number, max: number): number[];

export interface SensitivityRow {
  person: number;
  param: typeof PARAMS[number];
  label: string;
  winAtMin: number;
  winAtMax: number;
  recAtMinLabel: string;
  recAtMaxLabel: string;
  swing: number;
}
export function sensitivity(
  input: HouseholdInput,
  s: SimSettings,
  cfg: PricingConfig,
  baselineComboId: string,
  iterations = 1000,
): SensitivityRow[];

export interface BreakEvenRow {
  from: string;
  to: string;
  feeGap: number;
  note?: string;
  items: { activity: string; ratePerUnitSaved: number; unitsToBreakEven: number }[];
}
export function breakEvens(cfg: PricingConfig): BreakEvenRow[];
```

- **`meanBreakdown`:** replays the seeded `sampleYear` sequence for `s.iterations` and prices only `combo` via `priceYear`, returning exact means over all `N` iterations for fixed adult fees, fixed kid fees, GOPB paid, each person's usage cost, household court cost, and total.
- **Sensitivity (tornado):** for each of the 16 inputs where `min < max`, run `simulate` twice with the same seed and `iterations`: once with that input fixed at `{min, min, min}` and once at `{max, max, max}`, all other inputs unchanged. Record the baseline recommended combo's win share in both runs, plus the label of the recommended combo in each run. `swing = |winAtMax − winAtMin|`. Sort by `swing` descending. The UI shows the top 8.
- **Break-even (static):** for each step, list `feeGap / rateDifference` for every activity with `rateDifference > 0`.
  - Steps: Individual Daily→Eagle (`420`), Eagle→Golden (`300`), Golden→Freedom (`240`); Couple Eagle→Golden (`575`), Golden→Freedom (`455`); Kid Eagle add-on→Golden add-on (`50`).
  - For Daily→Eagle, use GOPB-discounted event and court rates on the Daily side when `cfg.gopb.keep` is `true`, and attach a `note` stating that moving both adults off Daily also waives the `$80` GOPB family fee (reducing the combined household gap).
  - Example: Eagle→Golden individual gap = `$300`; indoor open play saves `$5`/session → `60` sessions; indoor court saves `$4`/hr → `75` hrs; indoor event saves `$2` → `150` events.

---

## 6. UI spec (`index.html`, `src/main.ts`, `src/ui/*.ts`, `src/styles.css`)

### 6.1 Layout
- **≥ 1024px:** two columns. Inputs and settings on the left (~420px), results on the right.
- **< 1024px:** one column. A **sticky bottom "Run simulation" bar** appears on screens `< 640px`.
- Must have **no horizontal scrolling at 375px**. Number inputs use `inputmode="decimal"`, are at least 44px tall, and wrap in a 3-column grid (`Least` / `Likely` / `Most`).
- Dark theme. CSS variables: `--bg #0a1628`, `--panel #12233d`, `--accent #c8f028` (lime), `--accent2 #00bf63` (green), `--text #e8eef7`, `--muted #8a9bb4`. System font stack.

### 6.2 Sections (top to bottom) and required `data-testid`s

1. **Header:** title "KBPP Membership Analyzer" and a one-line explanation.
2. **People** (`data-testid="person-{0..3}"`): one card per person with an editable name (defaults "Adult 1", "Adult 2", "Kid 1", "Kid 2"). Each card has 4 rows: Open play sessions/yr, Club events/yr, Court hours booked/yr, % indoor. Each row has three inputs with `data-testid="in-{person}-{param}-{min|mode|max}"`. Count rows show the hint `≈ {mode/52 to 1 decimal}/wk`. The court-hours row shows helper text: "Court time is booked by the top-tier adult. Count each court booking once for the household."
   - **Defaults (editable placeholders):**

     | Person | openPlay | events | courtHours | indoorPct |
     |---|---|---|---|---|
     | Adult 1 | 40/100/180 | 0/12/30 | 0/15/50 | 20/45/80 |
     | Adult 2 | 30/80/150 | 0/8/24 | 0/10/40 | 20/45/80 |
     | Kid 1 | 0/20/60 | 0/2/8 | 0/0/0 | 20/50/80 |
     | Kid 2 | 0/20/60 | 0/2/8 | 0/0/0 | 20/50/80 |
3. **Simulation settings:**
   - iterations select (`sel-iterations`: `1000` / `5000` / `10000`, default `10000`)
   - seed (`in-seed`, default `12345`)
   - three range sliders with live values (`rng-rho-adults`, `rng-rho-kids`, `rng-rho-adultkid`, `0`–`1`, step `0.05`)
   - checkbox `chk-kids-with-parent` (default checked)
   - checkbox `chk-gopb-keep` ("I'll keep my GOPB family membership ($80) regardless", default checked)
4. **Advanced pricing** (`<details data-testid="adv-pricing">`, collapsed): editable tables for §2.1 and §2.2, GOPB fee and discount, `coveredRule` select (default `allPaidAdults`), `freedomAllowsGoldenAddOn` checkbox (default checked), and a "Reset to site prices" button.
5. **Buttons:** `btn-run` ("Run simulation"), `btn-reset` (reset all inputs to defaults), `btn-share` (copies the URL with state and shows brief feedback).
6. **Validation:** each range needs `0 ≤ min ≤ mode ≤ max`, and `indoorPct ≤ 100`. Show an inline error under the row (`data-testid="err-{person}-{param}"`) and disable `btn-run` while any error exists. Show Cholesky failure as an error banner (`data-testid="err-correlation"`).
7. **Results** (`data-testid="results"`, hidden until the first run). Show a spinner/"Running…" state; use `setTimeout(0)` so the paint happens before the synchronous simulation.
   1. **Recommendation card** (`rec-card`): the plan label, "cheapest in X% of N simulated years (±SE)", expected annual cost, and P10–P90. If `lowestMeanIndex` or `lowestRegretIndex` differs from the recommendation, add a note naming that plan with its mean and regret.
   2. **Win-share bar chart** (`chart-wins`): top 8 combos by win share, plus "All others".
   3. **Cost distribution chart** (`chart-hist`): 40-bin histograms (Chart.js line chart with fill) for the top 4 combos by win share, plus the "best each year" distribution. All series share one bin range.
   4. **Comparison table** (`tbl-compare`): top 10 combos with columns Plan, Fixed cost, Win %, Mean, Median, P10, P90, Expected regret. Highlight the best value in each column.
   5. **Per-person breakdown** (`tbl-people`): computed via `meanBreakdown` for the recommended combo — each person's mean usage cost, mean household court cost, adult/kid fixed fees, GOPB fee, and total.
   6. **Sensitivity tornado** (`chart-tornado`): computed after main results render (deferred with `setTimeout`). Horizontal floating bar from `winAtMin` to `winAtMax`, labeled `"{person name} · {param}"`. If the recommended plan changes at either end, show that under the chart.
   7. **Break-even table** (`tbl-breakeven`).
   8. **Things to consider** (`considerations`): static bullets plus dynamic bullets:
      - Eagle can upgrade to Golden mid-year by paying the difference, so starting on Eagle keeps the option open. *(Dynamic: show when an Eagle plan is in the top 3.)*
      - Booking windows: Daily 2 days, Eagle 7, Golden and Freedom 12.
      - Each membership can hold only one concurrent court reservation at a time.
      - Rain can cancel outdoor reservations, and Oklahoma weather pushes play indoors. Try raising % indoor.
      - Prepaid unlimited plans tend to make people play more. *(Dynamic: if Freedom wins < 50%, note how much extra play would flip it from the break-even table.)*
      - GOPB: by default, the $80 family fee is waived only when both adults hold paid KBPP plans (configurable in Advanced pricing). On Daily with GOPB, the household pays $80 and gets $2 off each club event and court-hour.
      - Lessons, clinics, drills, tournaments, and special events are excluded from every plan.
      - Easy 3-Pay is 0% interest, so it doesn't change the annual cost.
      - Early Bird perks are excluded (D4). Phase 1 runs Dec 11 – Jan 17 and would make paid membership plans cheaper.
   9. **Show your work** (`<details data-testid="show-work">`, collapsed), containing:
      - the pricing tables actually used
      - PERT α, β, mean, and SD for each input
      - the 4×4 correlation matrix
      - the cost formula (§3.2)
      - the GOPB rules
      - the combo count
      - the first 25 simulated years (each person's counts and indoor %, the best combo, and its cost)
      - the convergence note (`±SE`)

### 6.3 State
- Store `{ input, settings, pricing }` in `localStorage['kbpp-analysis:v1']` on every change. Load it on startup.
- `btn-share` writes `#s=<base64url(JSON)>` to the URL and copies it. On load, URL hash wins over `localStorage`. Bad or invalid state falls back silently to defaults.

### 6.4 Charts
Chart.js v4, registering only the components used. Destroy old chart instances before re-rendering. Set `maintainAspectRatio: false` inside fixed-height containers (300px desktop, 260px mobile).

---

## 7. Project layout

```
kbpp_analysis/
  prompt.md
  docs/IMPLEMENTATION_PLAN.md
  index.html
  package.json  tsconfig.json  vite.config.ts  playwright.config.ts  .gitignore  README.md
  src/
    main.ts  styles.css
    pricing.ts  random.ts  pert.ts  simulate.ts  analysis.ts
    defaults.ts                  # default inputs + settings
    ui/ form.ts  results.ts  charts.ts  state.ts  format.ts
  tests/
    pricing.test.ts  pert.test.ts  random.test.ts  simulate.test.ts  analysis.test.ts  state.test.ts
  e2e/
    app.spec.ts
  .github/workflows/ci.yml
```

---

## 8. Testing

### 8.1 Unit & property tests (Vitest + fast-check)
- **pricing:**
  - `enumerateAdultSetups().length === 16`
  - combo counts: `223` (`keep=true`), `309` (`keep=false, allPaidAdults`), `227` (`keep=false, anyPaidAdult`)
  - eligibility: `eagleAddOn` disallowed for `(daily, daily)` and allowed whenever any adult is `eagle`, `golden`, or `freedom`; `goldenAddOn` allowed with `golden`/`freedom` and disallowed for `freedom` when `freedomAllowsGoldenAddOn = false`
  - `splitIndoor` rounding
  - **the §3.3 worked example** (all 7 totals, cheapest combo = Couple Eagle + eagleAddOn ×2 at `$1665`, and `anyPaidAdult` drop to `$1735` for `(golden, daily)`)
  - booker = top-tier adult (e.g., `(freedom, daily)` pays `$0` for courts)
  - GOPB: `(daily, daily)` and `(golden, daily)` pay `$80` under default `allPaidAdults` with `keep = true`; `(golden, eagle)` pays `$0`; Daily discount applies to events and courts (never open play); with `keep = false`, uncovered setups have two variants
- **pert:**
  - `pertParams(0, 5, 10)` gives `α = β = 3`, `mean = 5`
  - `betaInc(0.5, 2, 2) ≈ 0.5`, `betaInc(0.3, 2, 5) ≈ 0.579825` (tol `1e-6`)
  - sampler is monotone in `u` and returns exact `a` at `u = 0` and exact `b` at `u = 1`
  - sample mean of 20k draws ≈ PERT mean (tol 1%)
  - degenerate range (`a === b`) returns constant `a` with `sd = 0`
- **random:**
  - same seed gives same sequence
  - Cholesky of a known 2×2 matrix; PSD Cholesky succeeds when `rhoAdults = 1, rhoKids = 1, rhoAdultKid = 1`; returns `null` for a non-PSD matrix (`rhoAdults = 0, rhoKids = 0, rhoAdultKid = 0.9`)
  - `normCdf(0) = 0.5`, `normCdf(1.96) ≈ 0.975`
- **simulate:**
  - deterministic for a fixed seed
  - empirical Pearson correlation of A1/A2 `openPlay` is ≈ `0.8 ± 0.05` when ranges are wide
  - with `kidsOnlyWithParent = true`, `kid ≤ max(adult)` for every count param in every sampled year
  - simulated costs match `priceYear` and `bestIndex` matches brute-force minimum (with tie-break)
  - 10,000 iterations run in `< 3 s` in Node
- **analysis:**
  - `percentile` against known arrays
  - win shares sum to `1`
  - `meanRegret ≥ 0` and is `0` for a combo that always wins
  - `meanBreakdown` total matches `stats` mean for the recommended combo
  - histogram counts sum to `N`
  - break-even Eagle→Golden indoor open play = `60`
- **Property tests (fast-check):**
  - minimum cost ≤ cost of every combo
  - increasing any count never decreases any combo's cost
  - Couple Freedom total == its `fixedCost` when kids have 0 usage
  - total cost is always non-negative
- **state:** base64url round-trip; invalid/corrupt state falls back to defaults.

### 8.2 E2E (Playwright; projects Desktop Chrome `1366×800` and Pixel 7)
1. Load the page: 4 person cards are visible, and results are hidden.
2. Click `btn-run`. Within 10 s, `rec-card` is visible and contains `"%"`, and `chart-wins`, `chart-hist`, and `tbl-compare` are visible.
3. Set Adult 1 `openPlay` `min > mode`. The error is shown and `btn-run` is disabled.
4. Set every person to `0/0/0` usage, with iterations at `1000`, and run. The recommendation is the `(daily, daily) + daily + daily` combo (labeled Daily).
5. `document.documentElement.scrollWidth <= window.innerWidth` on both projects.
6. `show-work` opens and contains `"α"`.

### 8.3 Scripts (`package.json`)
```json
{
  "dev": "vite",
  "build": "tsc --noEmit && vite build",
  "preview": "vite preview --port 4173",
  "typecheck": "tsc --noEmit",
  "test": "vitest run",
  "test:e2e": "playwright test"
}
```
Playwright `webServer`: `npm run build && npm run preview` (reuse if already running). Set `baseURL: 'http://localhost:4173/kbpp-analysis/'`.

---

## 9. Dependencies
- **Runtime:** `chart.js` (v4)
- **Dev:** `vite`, `typescript`, `vitest`, `fast-check`, `@playwright/test`, `@types/node`
- Do not add anything else.

`vite.config.ts`: `base: '/kbpp-analysis/'` and `test: { environment: 'node', include: ['tests/**/*.test.ts'] }`.

---

## 10. CI/CD (`.github/workflows/ci.yml`), modeled on `lmnt-calculator`
- Triggers: `push`, `pull_request`, `workflow_dispatch`. Concurrency group per ref.
- **Job `test`:** `actions/checkout@v5`, `actions/setup-node@v5` (node 24, npm cache), `npm ci`, `npm run typecheck`, `npm test`.
- **Job `e2e`:** `npm ci`, Playwright Chromium cache + install, `npm run build`, `npm run test:e2e`, upload `playwright-report/` on failure.
- **Job `deploy`:** runs only on push to `main` and `needs: [test, e2e]`. Permissions `contents: read`, `pages: write`, `id-token: write`. Steps: `npm run build`, `actions/configure-pages@v5`, `actions/upload-pages-artifact@v4` (`dist`), `actions/deploy-pages@v4`.

**Repo setup & deploy:**
1. `git init -b main`, commit.
2. `gh repo create mattbat/kbpp-analysis --public --source . --push`
3. `gh api -X POST repos/mattbat/kbpp-analysis/pages -f build_type=workflow`
4. Verify CI is green and `https://mattbat.com/kbpp-analysis/` loads after deploy.

> [!NOTE]
> On this Windows machine, PowerShell blocks `npm.ps1`. Use **`npm.cmd` / `npx.cmd`** in local commands.

---

## 11. Build stages

```mermaid
flowchart LR
  T1["T1 Scaffold"] --> T2["T2 random + pert"]
  T1 --> T3["T3 pricing"]
  T2 --> T4["T4 simulate + analysis"]
  T3 --> T4
  T4 --> T5["T5 UI"]
  T5 --> T6["T6 E2E + CI"]
  T6 --> T7["T7 Repo + deploy"]
  T7 --> T8["T8 Independent review"]
```

| Stage | Scope (files) | Done when |
|---|---|---|
| T1 Scaffold | `package.json`, `tsconfig.json` (strict, `noUncheckedIndexedAccess`), `vite.config.ts`, `index.html` shell, `src/main.ts` stub, `.gitignore`, `README.md` | `npm.cmd install`, `npm.cmd run build`, and `npm.cmd test` succeed |
| T2 random + pert | `src/random.ts`, `src/pert.ts`, tests | All §8.1 random/pert tests pass |
| T3 pricing | `src/pricing.ts`, `tests/pricing.test.ts` | All §8.1 pricing tests pass, including §3.3 worked example |
| T4 simulate + analysis | `src/simulate.ts`, `src/analysis.ts`, `src/defaults.ts`, tests (incl. property tests) | All tests pass; 10k iterations `< 3 s` in Node |
| T5 UI | `index.html`, `src/ui/*`, `src/styles.css`, `src/main.ts`, `tests/state.test.ts` | Every §6 section works at 1366px and 375px; typecheck clean |
| T6 E2E + CI | `playwright.config.ts`, `e2e/app.spec.ts`, `.github/workflows/ci.yml` | `npm.cmd run test:e2e` passes locally on Desktop Chrome + Pixel 7 |
| T7 Repo + deploy | git init, push `mattbat/kbpp-analysis`, enable Pages | GitHub Actions CI green and `https://mattbat.com/kbpp-analysis/` loads |
| T8 Review | independent verification pass | Confirms §3.3, GOPB rules, booker rule, kids cap, and mobile layout |

---

## Appendix: combo count check

| Adult setup | Covered (`allPaidAdults`) | Eligible kid options | Kid pairs |
|---|---|---|---|
| couple eagle | yes | daily, eagleAddOn, junior (3) | 9 |
| couple golden | yes | daily, eagleAddOn, goldenAddOn, junior (4) | 16 |
| couple freedom | yes | daily, eagleAddOn, goldenAddOn, junior (4) | 16 |
| daily, daily | no | daily, junior (2) | 4 |
| daily, eagle / eagle, daily | no | daily, eagleAddOn, junior (3 each) | 18 |
| daily, golden / golden, daily | no | daily, eagleAddOn, goldenAddOn, junior (4 each) | 32 |
| daily, freedom / freedom, daily | no | daily, eagleAddOn, goldenAddOn, junior (4 each) | 32 |
| eagle, golden / golden, eagle | yes | daily, eagleAddOn, goldenAddOn, junior (4 each) | 32 |
| eagle, freedom / freedom, eagle | yes | daily, eagleAddOn, goldenAddOn, junior (4 each) | 32 |
| golden, freedom / freedom, golden | yes | daily, eagleAddOn, goldenAddOn, junior (4 each) | 32 |
| **Total (`keep = true`)** | | | **223** |
| **Total (`keep = false, allPaidAdults`)** | 86 uncovered × 2 + 137 covered | | **309** |
| **Total (`keep = false, anyPaidAdult`)** | 4 uncovered × 2 + 219 covered | | **227** |
