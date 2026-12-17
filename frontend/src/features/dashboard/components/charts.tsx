import type { Severity, TrendPoint } from "../data/previewData";
import { severityLabels } from "../data/previewData";

/**
 * Dependency-free SVG/CSS visualisations for the dashboard.
 *
 * Everything is generated from the preview fixture arrays, is deterministic, and
 * animates with CSS only (stroke draw, width growth, ring fill) so the charts
 * respect `prefers-reduced-motion` through the global rule.
 */

function sparkPath(values: readonly number[], width: number, height: number): string {
  if (values.length === 0) {
    return "";
  }
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const step = values.length > 1 ? width / (values.length - 1) : width;

  return values
    .map((value, index) => {
      const x = index * step;
      const y = height - ((value - min) / span) * (height - 4) - 2;
      return `${index === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(" ");
}

export function Sparkline({
  values,
  tone = "accent",
  label,
}: {
  readonly values: readonly number[];
  readonly tone?: "accent" | "danger" | "muted";
  readonly label: string;
}) {
  return (
    <svg
      className={`sparkline sparkline--${tone}`}
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
    >
      <path className="sparkline__area" d={`${sparkPath(values, 100, 32)} L100,32 L0,32 Z`} />
      <path className="sparkline__line" d={sparkPath(values, 100, 32)} />
    </svg>
  );
}

const CHART = { width: 720, height: 240, left: 36, right: 12, top: 16, bottom: 28 };

function trendGeometry(points: readonly TrendPoint[], accessor: (p: TrendPoint) => number) {
  const max = Math.ceil(Math.max(...points.map(accessor), 10) / 10) * 10;
  const innerWidth = CHART.width - CHART.left - CHART.right;
  const innerHeight = CHART.height - CHART.top - CHART.bottom;
  const step = points.length > 1 ? innerWidth / (points.length - 1) : innerWidth;

  const coords = points.map((point, index) => ({
    x: CHART.left + index * step,
    y: CHART.top + innerHeight - (accessor(point) / max) * innerHeight,
  }));

  const line = coords
    .map((coord, index) => `${index === 0 ? "M" : "L"}${coord.x.toFixed(1)},${coord.y.toFixed(1)}`)
    .join(" ");
  const area = `${line} L${coords.at(-1)?.x.toFixed(1)},${CHART.top + innerHeight} L${CHART.left},${CHART.top + innerHeight} Z`;

  return { max, coords, line, area };
}

export function TrendChart({ points }: { readonly points: readonly TrendPoint[] }) {
  const total = trendGeometry(points, (point) => point.total);
  const critical = trendGeometry(points, (point) => point.critical);
  const gridValues = [0, total.max / 2, total.max];

  return (
    <div className="trend-chart">
      <svg
        viewBox={`0 0 ${CHART.width} ${CHART.height}`}
        role="img"
        aria-label={`Findings trend over ${points.length} days: open findings fell from ${points[0]?.total} to ${points.at(-1)?.total}, critical from ${points[0]?.critical} to ${points.at(-1)?.critical}.`}
      >
        <defs>
          <linearGradient id="sf-trend-area" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--sf-accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--sf-accent)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {gridValues.map((value) => {
          const y =
            CHART.top +
            (CHART.height - CHART.top - CHART.bottom) -
            (value / total.max) * (CHART.height - CHART.top - CHART.bottom);
          return (
            <g key={value}>
              <line
                className="trend-chart__grid"
                x1={CHART.left}
                x2={CHART.width - CHART.right}
                y1={y}
                y2={y}
              />
              <text className="trend-chart__axis" x={CHART.left - 8} y={y + 4} textAnchor="end">
                {Math.round(value)}
              </text>
            </g>
          );
        })}

        {points.map((point, index) =>
          index % 3 === 0 ? (
            <text
              key={point.label}
              className="trend-chart__axis"
              x={total.coords[index]?.x}
              y={CHART.height - 8}
              textAnchor="middle"
            >
              {point.label}
            </text>
          ) : null,
        )}

        <path className="trend-chart__area" d={total.area} fill="url(#sf-trend-area)" />
        <path className="trend-chart__line" d={total.line} />
        <path className="trend-chart__line trend-chart__line--critical" d={critical.line} />
        <circle
          className="trend-chart__dot trend-chart__dot--critical"
          cx={critical.coords.at(-1)?.x}
          cy={critical.coords.at(-1)?.y}
          r="3.5"
        />
        <circle
          className="trend-chart__dot"
          cx={total.coords.at(-1)?.x}
          cy={total.coords.at(-1)?.y}
          r="4"
        />
      </svg>
      <div className="trend-chart__legend">
        <span className="legend legend--total">All open findings</span>
        <span className="legend legend--critical">Critical</span>
      </div>
    </div>
  );
}

export function SeverityBar({
  totals,
}: {
  readonly totals: Readonly<Record<Severity, number>>;
}) {
  const total = totals.critical + totals.high + totals.medium + totals.low;

  return (
    <div className="severity-bar-wrap">
      <div
        className="severity-bar"
        role="img"
        aria-label={`Open findings: ${totals.critical} critical, ${totals.high} high, ${totals.medium} medium, ${totals.low} low.`}
      >
        {(["critical", "high", "medium", "low"] as const).map((severity) =>
          totals[severity] > 0 ? (
            <span
              key={severity}
              className={`severity-bar__segment severity-bar__segment--${severity}`}
              style={{ flexGrow: totals[severity] }}
            />
          ) : null,
        )}
        {total === 0 ? <span className="severity-bar__empty" /> : null}
      </div>
      <dl className="severity-legend">
        {(["critical", "high", "medium", "low"] as const).map((severity) => (
          <div key={severity}>
            <dt>
              <span className={`dot dot--${severity}`} aria-hidden="true" />
              {severityLabels[severity]}
            </dt>
            <dd>{totals[severity]}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function ProgressRing({
  value,
  caption,
}: {
  readonly value: number;
  readonly caption: string;
}) {
  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference * (1 - Math.max(0, Math.min(100, value)) / 100);

  return (
    <div className="progress-ring">
      <svg viewBox="0 0 128 128" role="img" aria-label={`${value} percent ${caption}`}>
        <circle className="progress-ring__track" cx="64" cy="64" r={radius} />
        <circle
          className="progress-ring__value"
          cx="64"
          cy="64"
          r={radius}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
        />
      </svg>
      <span className="progress-ring__label">{value}%</span>
    </div>
  );
}
