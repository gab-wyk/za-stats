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
import { num } from "../lib/format";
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

export interface Series {
  label: string;
  data: (number | null)[];
  colorVar: string;
  dashed?: boolean;
  /** Where the line's name stands: over or under its point `at`. Without it, at the line's end; null for no name. */
  name?: { text?: string[]; at: number; side: "over" | "under" } | null;
}

/** How an axis and its tooltip write a figure, and where the grid lines go. */
export interface ValueAxis {
  min: number;
  max: number;
  ticks: number[];
  /** On the axis. */
  tick: (v: number) => string;
  /** In the tooltip. */
  value: (v: number) => string;
  /** The line the others are read against, in ink. */
  reference?: number;
}

/** The names of the lines, written on the chart where there is room (a legend stands above it where not). */
const lineNames = {
  id: "lineNames",
  afterDatasetsDraw(chart: Chart, _args: unknown, o: { on?: boolean; series?: Series[] }) {
    if (!o.on || !o.series) return;
    const { ctx, chartArea } = chart;
    ctx.save();
    ctx.font = LABEL_FONT;
    ctx.fillStyle = cssVar("--ink-2");
    const ends: { text: string; colour: string; y: number }[] = [];
    o.series.forEach((s, i) => {
      if (s.name === null) return;
      const points = chart.getDatasetMeta(i).data;
      const p = s.name ? points[s.name.at] : points.at(-1);
      if (!p) return;
      if (!s.name) {
        ends.push({ text: s.label, colour: cssVar(s.colorVar), y: p.y });
        return;
      }
      const over = s.name.side === "over";
      ctx.textAlign = over ? "right" : "left";
      ctx.textBaseline = over ? "bottom" : "top";
      (s.name.text ?? [s.label]).forEach((line, n) =>
        ctx.fillText(line, p.x + (over ? -4 : 4), p.y + (over ? -4 : 6) + n * NAME_ROW),
      );
    });
    // Names that would touch are moved apart, in the order of their lines.
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ends.sort((a, b) => a.y - b.y);
    const mean = ends.reduce((t, e) => t + e.y, 0) / (ends.length || 1);
    for (let i = 1; i < ends.length; i++) ends[i]!.y = Math.max(ends[i]!.y, ends[i - 1]!.y + NAME_ROW);
    const shift = ends.reduce((t, e) => t + e.y, 0) / (ends.length || 1) - mean;
    // The lines end close together, so each name carries a dash of its line's colour.
    for (const e of ends) {
      ctx.fillText(e.text, chartArea.right + 24, e.y - shift);
      ctx.fillStyle = e.colour;
      ctx.fillRect(chartArea.right + 8, e.y - shift - 1, 12, 2);
      ctx.fillStyle = cssVar("--ink-2");
    }
    ctx.restore();
  },
};
const NAME_ROW = 16;
const LABEL_FONT = '13px "Libre Franklin", "Helvetica Neue", Arial, sans-serif';
Chart.register(lineNames);
/** Wide enough for names on the lines. */
const ROOM = "(min-width: 30rem)";

function base(labels: string[], axis: ValueAxis) {
  const ink2 = cssVar("--ink-2");
  const grid = cssVar("--line");
  const ink = cssVar("--ink");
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
            `${ctx.dataset.label ?? ""}: ${ctx.parsed.y === null ? "no figure" : axis.value(ctx.parsed.y)}`,
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        border: { color: cssVar("--line-2") },
        ticks: {
          color: ink2,
          maxRotation: 0,
          autoSkip: false,
          callback: (_v: string | number, i: number) => labels[i] ?? "",
        },
      },
      y: {
        min: axis.min,
        max: axis.max,
        grid: {
          color: (c: { tick?: { value: number } }) => (c.tick?.value === axis.reference ? ink : grid),
          drawTicks: false,
        },
        border: { display: false },
        afterBuildTicks: (scale: { ticks: { value: number }[] }) => {
          scale.ticks = axis.ticks.map((value) => ({ value }));
        },
        ticks: {
          color: ink2,
          padding: 8,
          autoSkip: false,
          callback: (v: string | number) => axis.tick(Number(v)),
        },
      },
    },
  };
}

/**
 * Lines with their names on them. `titles` head the tooltip; `labels` are what the axis prints ("" for none).
 * On a narrow screen `legend` (the names with their colours, above the chart) is shown instead of the names.
 */
export function lineChart(
  canvas: HTMLCanvasElement,
  labels: string[],
  titles: string[],
  series: Series[],
  axis: ValueAxis,
  legend: HTMLElement | null,
): Chart {
  const datasets: ChartDataset<"line">[] = series.map((s) => {
    const color = cssVar(s.colorVar);
    return {
      label: s.label,
      data: s.data,
      borderColor: color,
      backgroundColor: color,
      borderWidth: 2,
      borderDash: s.dashed ? [5, 4] : [],
      borderJoinStyle: "round",
      pointRadius: 0,
      pointHoverRadius: 4,
      pointHitRadius: 12,
      spanGaps: false,
      tension: 0,
    };
  });
  const options = base(labels, axis);
  const room = matchMedia(ROOM);
  const probe = canvas.getContext("2d");
  if (probe) probe.font = LABEL_FONT;
  const right = Math.max(
    0,
    ...series.filter((s) => s.name === undefined).map((s) => (probe?.measureText(s.label).width ?? 0) + 28),
  );
  const chart = new Chart(canvas, {
    type: "line",
    data: { labels: titles, datasets },
    options: { ...options, plugins: { ...options.plugins, lineNames: { on: false, series } } as object },
  });
  const fit = () => {
    if (legend) legend.hidden = room.matches;
    chart.options.layout = { padding: { right: room.matches ? right : 0 } };
    (chart.options.plugins as { lineNames: { on: boolean } }).lineNames.on = room.matches;
    chart.update();
  };
  fit();
  room.addEventListener("change", fit);
  return chart;
}

export interface ScatterOptions {
  xLabel: string;
  yLabel: string;
  /** The tooltip of a point: the precinct and both figures with their units. */
  tip: (index: number) => string;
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
  const axis = (title: string, lines: boolean) => ({
    type: "logarithmic" as const,
    title: { display: true, text: title, color: ink2 },
    grid: { color: grid, display: lines, drawTicks: false },
    border: { display: !lines, color: cssVar("--line-2") },
    // Only the powers of ten: a log axis's other steps would fill the chart with lines.
    afterBuildTicks: (scale: { ticks: { value: number }[] }) => {
      scale.ticks = scale.ticks.filter((t) => Math.abs(Math.log10(t.value) % 1) < 1e-6);
    },
    ticks: {
      color: ink2,
      padding: 8,
      maxRotation: 0,
      autoSkip: false,
      callback: (v: string | number) => {
        const n = Number(v);
        return num(n, n < 1 ? Math.round(-Math.log10(n)) : 0);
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
          backgroundColor: `${ink2}66`,
          borderWidth: 0,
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
            label: (ctx: TooltipItem<"scatter">) => o.tip(ctx.dataIndex),
          },
        },
      },
      scales: { x: axis(o.xLabel, false), y: axis(o.yLabel, true) },
      onClick: (_e, els) => {
        const first = els[0];
        if (first && o.onClick) o.onClick(first.index);
      },
    },
  });
}
