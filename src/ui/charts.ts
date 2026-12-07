import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';
import { histogram, type SensitivityRow, type TierDriverSummary } from '../analysis.ts';
import type { SimResult } from '../simulate.ts';
import { fmtMoney, fmtPct } from './format.ts';

Chart.register(
  BarController,
  BarElement,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
  Filler,
);

export interface ChartPlanRow {
  label: string;
  winShare: number;
  repIndex: number;
}

const activeCharts = new Map<string, Chart>();

export function destroyChart(key: string): void {
  const existing = activeCharts.get(key);
  if (existing) {
    existing.destroy();
    activeCharts.delete(key);
  }
}

export function destroyAllCharts(): void {
  for (const ch of activeCharts.values()) {
    ch.destroy();
  }
  activeCharts.clear();
}

function shortLabel(label: string, maxLen = 42): string {
  return label.length > maxLen ? label.slice(0, maxLen - 1) + '…' : label;
}

export function renderWinShareChart(
  canvas: HTMLCanvasElement,
  rows: ChartPlanRow[],
): void {
  destroyChart('wins');

  const top = rows.slice(0, 8).filter((s) => s.winShare > 0);
  const topSum = top.reduce((acc, s) => acc + s.winShare, 0);
  const others = Math.max(0, 1 - topSum);

  const labels = top.map((s) => shortLabel(s.label));
  const data = top.map((s) => +(s.winShare * 100).toFixed(2));
  const colors: string[] = top.map((_, i) => (i === 0 ? '#c8f028' : i === 1 ? '#00bf63' : '#3b82f6'));

  if (others > 0.0005) {
    labels.push('All others');
    data.push(+(others * 100).toFixed(2));
    colors.push('#64748b');
  }

  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Cheapest (% of years)',
          data,
          backgroundColor: colors,
          borderRadius: 6,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.parsed.x?.toFixed(1) ?? '0'}% of simulated years`,
          },
        },
      },
      scales: {
        x: {
          min: 0,
          max: 100,
          grid: { color: 'rgba(138, 155, 180, 0.16)' },
          ticks: {
            color: '#8a9bb4',
            callback: (v) => `${v}%`,
          },
        },
        y: {
          grid: { display: false },
          ticks: { color: '#e8eef7', font: { size: 11 } },
        },
      },
    },
  });

  activeCharts.set('wins', chart);
}

const HIST_COLORS = [
  { stroke: '#c8f028', fill: 'rgba(200, 240, 40, 0.14)' },
  { stroke: '#00bf63', fill: 'rgba(0, 191, 99, 0.12)' },
  { stroke: '#38bdf8', fill: 'rgba(56, 189, 248, 0.10)' },
  { stroke: '#f59e0b', fill: 'rgba(245, 158, 11, 0.10)' },
];

export function renderHistogramChart(
  canvas: HTMLCanvasElement,
  sim: SimResult,
  rows: ChartPlanRow[],
): void {
  destroyChart('hist');

  const top4 = rows.slice(0, 4);
  const C = sim.combos.length;
  const N = sim.iterations;
  const BINS = 40;

  let globalMin = Infinity;
  let globalMax = -Infinity;

  const seriesValues: Float64Array[] = top4.map((st) => {
    const arr = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const v = sim.costs[i * C + st.repIndex]!;
      arr[i] = v;
      if (v < globalMin) globalMin = v;
      if (v > globalMax) globalMax = v;
    }
    return arr;
  });

  for (let i = 0; i < N; i++) {
    const v = sim.bestCost[i]!;
    if (v < globalMin) globalMin = v;
    if (v > globalMax) globalMax = v;
  }

  if (globalMax <= globalMin) {
    globalMax = globalMin + 100;
  }

  const binWidth = (globalMax - globalMin) / BINS;
  const labels = Array.from({ length: BINS }, (_, i) =>
    fmtMoney(globalMin + (i + 0.5) * binWidth),
  );

  const datasets = top4.map((st, idx) => {
    const counts = histogram(seriesValues[idx]!, BINS, globalMin, globalMax);
    const pct = counts.map((c) => +((c / N) * 100).toFixed(2));
    const palette = HIST_COLORS[idx % HIST_COLORS.length]!;
    return {
      label: shortLabel(st.label, 34),
      data: pct,
      borderColor: palette.stroke,
      backgroundColor: palette.fill,
      borderWidth: 2,
      pointRadius: 0,
      fill: true,
      tension: 0.2,
    };
  });

  const optCounts = histogram(sim.bestCost, BINS, globalMin, globalMax);
  datasets.push({
    label: 'Best each year (hindsight)',
    data: optCounts.map((c) => +((c / N) * 100).toFixed(2)),
    borderColor: '#e8eef7',
    backgroundColor: 'rgba(232, 238, 247, 0.06)',
    borderWidth: 1.5,
    pointRadius: 0,
    fill: false,
    tension: 0.2,
  });

  const chart = new Chart(canvas, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: '#e8eef7', boxWidth: 12, font: { size: 11 } },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y?.toFixed(2) ?? '0'}%`,
          },
        },
      },
      scales: {
        x: {
          grid: { color: 'rgba(138, 155, 180, 0.1)' },
          ticks: { color: '#8a9bb4', maxTicksLimit: 8 },
        },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(138, 155, 180, 0.16)' },
          ticks: {
            color: '#8a9bb4',
            callback: (v) => `${v}%`,
          },
        },
      },
    },
  });

  activeCharts.set('hist', chart);
}

export function renderTornadoChart(
  canvas: HTMLCanvasElement,
  rows: SensitivityRow[],
  baselineLabel: string,
): void {
  destroyChart('tornado');

  const top = rows.slice(0, 8);
  const labels = top.map((r) => r.label);
  const data = top.map((r): [number, number] => {
    const a = +(r.winAtMin * 100).toFixed(1);
    const b = +(r.winAtMax * 100).toFixed(1);
    return a <= b ? [a, b] : [b, a];
  });
  const bg = top.map((r) =>
    r.winAtMax >= r.winAtMin ? 'rgba(0, 191, 99, 0.8)' : 'rgba(245, 158, 11, 0.8)',
  );

  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: `Win share of ${shortLabel(baselineLabel, 28)}`,
          data,
          backgroundColor: bg,
          borderRadius: 5,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const row = top[ctx.dataIndex];
              if (!row) return '';
              return `At least: ${fmtPct(row.winAtMin)} → At most: ${fmtPct(row.winAtMax)} (swing ${fmtPct(row.swing)})`;
            },
          },
        },
      },
      scales: {
        x: {
          min: 0,
          max: 100,
          grid: { color: 'rgba(138, 155, 180, 0.16)' },
          ticks: {
            color: '#8a9bb4',
            callback: (v) => `${v}%`,
          },
        },
        y: {
          grid: { display: false },
          ticks: { color: '#e8eef7', font: { size: 11 } },
        },
      },
    },
  });

  activeCharts.set('tornado', chart);
}

export function renderDriversChart(
  canvas: HTMLCanvasElement,
  tiers: TierDriverSummary[],
): void {
  destroyChart('drivers');

  const labels = tiers.map((t) => t.shortName);
  const fixedData = tiers.map((t) => Math.round(t.breakdown.fixedTotal));
  const openPlayData = tiers.map((t) =>
    Math.round(t.breakdown.openPlayOut + t.breakdown.openPlayIn),
  );
  const courtData = tiers.map((t) => Math.round(t.breakdown.courtOut + t.breakdown.courtIn));
  const eventsData = tiers.map((t) => Math.round(t.breakdown.eventsOut + t.breakdown.eventsIn));

  const chart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Fixed fees + GOPB',
          data: fixedData,
          backgroundColor: '#475569',
          borderRadius: 3,
        },
        {
          label: 'Open play',
          data: openPlayData,
          backgroundColor: '#c8f028',
          borderRadius: 3,
        },
        {
          label: 'Court hours',
          data: courtData,
          backgroundColor: '#38bdf8',
          borderRadius: 3,
        },
        {
          label: 'Club events',
          data: eventsData,
          backgroundColor: '#f59e0b',
          borderRadius: 3,
        },
      ],
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          position: 'bottom',
          labels: { color: '#e8eef7', boxWidth: 12, font: { size: 11 } },
        },
        tooltip: {
          callbacks: {
            label: (ctx) => {
              const tier = tiers[ctx.dataIndex];
              const val = ctx.parsed.x ?? 0;
              const pct = tier && tier.breakdown.total > 0 ? (val / tier.breakdown.total) * 100 : 0;
              return `${ctx.dataset.label}: ${fmtMoney(val)} (${pct.toFixed(0)}%)`;
            },
            footer: (items) => {
              const idx = items[0]?.dataIndex;
              if (idx === undefined || !tiers[idx]) return '';
              return `Mean total: ${fmtMoney(tiers[idx]!.breakdown.total)}/yr`;
            },
          },
        },
      },
      scales: {
        x: {
          stacked: true,
          beginAtZero: true,
          grid: { color: 'rgba(138, 155, 180, 0.16)' },
          ticks: {
            color: '#8a9bb4',
            callback: (v) => fmtMoney(Number(v)),
          },
        },
        y: {
          stacked: true,
          grid: { display: false },
          ticks: { color: '#e8eef7', font: { size: 11 } },
        },
      },
    },
  });

  activeCharts.set('drivers', chart);
}
