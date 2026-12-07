# KBPP Membership Analyzer

A lightweight static web tool that runs a Monte Carlo simulation of a family's pickleball year at **KickingBird PicklePlaza (KBPP)**, prices every simulated year against every valid household membership combination, and reports which plan is cheapest most often—along with cost distributions, regret, per-person breakdowns, sensitivity analysis, and break-even tables.

Live tool: <https://mattbat.com/kbpp-analysis/>

## Features

- **4-person household inputs** (2 adults, 2 kids) with least / likely / most annual estimates for open play, club events, court hours booked, and % indoor play.
- **PERT distributions + Gaussian copula** with separate Adult↔Adult, Kid↔Kid, and Adult↔Kid correlations, plus a "kids only play with a parent" cap.
- **Complete household plan search** across couple plans, mixed individual adult tiers, kid add-on/junior options, and GOPB family membership rules.
- **Interactive charts & nuance:** win-share chart, cost distribution histograms, top-10 comparison table, per-person breakdown, sensitivity tornado chart, break-even table, practical considerations, and a collapsible "Show your work" section.
- **Local persistence & shareable URLs** (`localStorage` + `#s=` hash).

## Development

```bash
npm install
npm run dev
```

### Scripts

- `npm run typecheck` — TypeScript strict check
- `npm test` — Vitest unit and property tests
- `npm run build` — typecheck + production bundle
- `npm run test:e2e` — Playwright desktop & mobile E2E tests (runs against built preview server)

## Spec

See [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md).
