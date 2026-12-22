/** Thin Chart.js wrapper: only the pieces we use are registered (keeps the bundle small). */

import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  Filler,
  LinearScale,
  LineController,
  LineElement,
  LogarithmicScale,
  PointElement,
  ScatterController,
  Tooltip,
  type ChartDataset,
  type TooltipItem,
} from "chart.js";
import { INK_2 } from "../lib/palette";
import { cssVar } from "./theme";

Chart.register(
  BarController,
  BarElement,
  CategoryScale,
  Filler,
  LinearScale,
  LineController,
  LineElement,
  LogarithmicScale,
  PointElement,
  ScatterController,
  Tooltip,
);
Chart.defaults.font.family = '"Libre Franklin", "Helvetica Neue", Arial, sans-serif';
Chart.defaults.color = INK_2;

const nf = new Intl.NumberFormat("en-ZA");

export interface Series {
  label: string;
  data: (number | null)[];
  colorVar: string;
  dashed?: boolean;
}

function base(labels: string[]) {
  const ink2 = cssVar("--ink-2");
  const grid = cssVar("--line");
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: false as const,
    interaction: { mode: "index" as const, intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          label: (ctx: TooltipItem<"line" | "bar">) =>
            `${ctx.dataset.label ?? ""}: ${ctx.parsed.y === null ? "no data" : nf.format(ctx.parsed.y)}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { color: cssVar("--line-2") },
        ticks: { color: ink2, maxRotation: 0, autoSkip: true, maxTicksLimit: Math.min(10, labels.length) },
      },
      y: {
        beginAtZero: true,
        grid: { color: grid },
        border: { display: false },
        ticks: { color: ink2, callback: (v: string | number) => nf.format(Number(v)) },
      },
    },
  };
}

export function lineChart(canvas: HTMLCanvasElement, labels: string[], series: Series[]): Chart {
  const datasets: ChartDataset<"line">[] = series.map((s) => {
    const color = cssVar(s.colorVar);
    return {
      label: s.label,
      data: s.data,
      borderColor: color,
      backgroundColor: color,
      borderWidth: 2,
      borderDash: s.dashed ? [5, 4] : [],
      pointRadius: 2,
      pointHoverRadius: 5,
      pointHitRadius: 12,
      spanGaps: false,
      tension: 0,
    };
  });
  return new Chart(canvas, { type: "line", data: { labels, datasets }, options: base(labels) });
}

export interface ScatterOptions {
  xLabel: string;
  yLabel: string;
  /** Names for the tooltip, by point index. */
  names: string[];
  colorVar?: string;
  onClick?: (index: number) => void;
}

/** Log-log scatter of one point per area. Zero and missing values are left out by the caller. */
export function scatterChart(
  canvas: HTMLCanvasElement,
  points: { x: number; y: number }[],
  o: ScatterOptions,
): Chart {
  const ink2 = cssVar("--ink-2");
  const grid = cssVar("--line");
  const color = cssVar(o.colorVar ?? "--series-1");
  const axis = (title: string) => ({
    type: "logarithmic" as const,
    title: { display: true, text: title, color: ink2 },
    grid: { color: grid },
    border: { display: false },
    // Label only the powers of ten, so log axes don't stack labels on top of each other.
    ticks: {
      color: ink2,
      maxRotation: 0,
      autoSkip: false,
      callback: (v: string | number) => {
        const n = Number(v);
        if (!(n > 0)) return "";
        const m = n / 10 ** Math.floor(Math.log10(n) + 1e-9);
        return Math.abs(m - 1) < 1e-6 ? nf.format(n) : "";
      },
    },
  });
  return new Chart(canvas, {
    type: "scatter",
    data: {
      datasets: [
        {
          label: o.yLabel,
          data: points,
          backgroundColor: `${color}66`,
          borderColor: color,
          borderWidth: 0.5,
          pointRadius: 2.5,
          pointHoverRadius: 5,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx: TooltipItem<"scatter">) =>
              `${o.names[ctx.dataIndex] ?? ""}: ${nf.format(ctx.parsed.x ?? 0)}, ${nf.format(ctx.parsed.y ?? 0)}`,
          },
        },
      },
      scales: { x: axis(o.xLabel), y: axis(o.yLabel) },
      onClick: (_e, els) => {
        const first = els[0];
        if (first && o.onClick) o.onClick(first.index);
      },
    },
  });
}

/** Line chart with numeric labels already formatted; y axis does not start at zero. */
export function indexChart(
  canvas: HTMLCanvasElement,
  labels: string[],
  series: Series[],
  beginAtZero = false,
): Chart {
  const chart = lineChart(canvas, labels, series);
  const y = chart.options.scales?.["y"];
  if (y && "beginAtZero" in y) (y as { beginAtZero: boolean }).beginAtZero = beginAtZero;
  chart.update();
  return chart;
}
