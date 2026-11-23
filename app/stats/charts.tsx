/**
 * Server-rendered chart pieces for /stats — plain HTML/SVG, no client JS, so they load
 * fast on a phone and screenshot or print exactly as shown. Hover detail uses native
 * `title` tooltips; every chart also prints its numbers, so a screenshot loses nothing.
 */
import type { PyramidRow, RaceCell, SchoolChange } from "@/lib/stats";

// Girls / boys: categorical slots 1 and 2 of the dataviz reference palette, checked
// with its validator on the white page (CVD ΔE 24.7, contrast ≥ 3:1). Always shown
// beside a "Girls" / "Boys" label, never colour alone.
export const GIRLS = "#eb6834";
export const BOYS = "#2a78d6";
const INK_SECONDARY = "#52514e";
const INK_MUTED = "#898781";
const GRID = "#e1e0d9";
const CRITICAL = "#d03b3b";

/** Sequential blue, light → dark, for heatmap cells. */
const RAMP = [
  "#cde2fb", "#b7d3f6", "#9ec5f4", "#86b6ef", "#6da7ec", "#5598e7", "#3987e5",
  "#2a78d6", "#256abf", "#1c5cab", "#184f95", "#104281", "#0d366b",
];
const FIRST_DARK_STEP = 7; // white text from here on

export function shortDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

const fmt = (n: number, decimals = 0) =>
  // Fixed decimals, so a column of averages reads 21.0 beside 25.3, not 21.
  n.toLocaleString("en-GB", { maximumFractionDigits: decimals, minimumFractionDigits: decimals });

/** The unit you screenshot: a title, the chart, and a footnote saying what's counted. */
export function Card({
  title,
  subtitle,
  footnote,
  children,
}: {
  title: string;
  subtitle?: string;
  footnote: string;
  children: React.ReactNode;
}) {
  return (
    <section className="break-inside-avoid rounded-lg border border-gray-200 bg-white p-4 sm:p-5">
      <h2 className="text-lg font-semibold">{title}</h2>
      {subtitle && <p className="mt-0.5 text-sm" style={{ color: INK_SECONDARY }}>{subtitle}</p>}
      <div className="mt-4">{children}</div>
      <p className="mt-4 text-xs" style={{ color: INK_MUTED }}>{footnote}</p>
    </section>
  );
}

export function StatTiles({ tiles }: { tiles: { label: string; value: string; sub?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.label} className="rounded-lg border border-gray-200 bg-white p-3">
          <p className="text-sm" style={{ color: INK_SECONDARY }}>{t.label}</p>
          <p className="mt-1 text-2xl font-semibold">{t.value}</p>
          {t.sub && <p className="mt-0.5 text-xs" style={{ color: INK_MUTED }}>{t.sub}</p>}
        </div>
      ))}
    </div>
  );
}

export function GenderLegend() {
  return (
    <div className="flex gap-4 text-sm" style={{ color: INK_SECONDARY }}>
      {[
        ["Girls", GIRLS],
        ["Boys", BOYS],
      ].map(([label, color]) => (
        <span key={label} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-3 rounded-sm" style={{ background: color }} />
          {label}
        </span>
      ))}
    </div>
  );
}

const yearLabel = (yg: string) => (yg === "reception" ? "Rec" : yg.toUpperCase());

/** Girls to the left, boys to the right, one row per year group, Reception at the top —
 * shows both the fall-off with age and the girls/boys balance at a glance. */
export function Pyramid({ rows, decimals = 0 }: { rows: PyramidRow[]; decimals?: number }) {
  const max = Math.max(1, ...rows.flatMap((r) => [r.girls ?? 0, r.boys ?? 0]));
  const side = (value: number | null, color: string, align: "left" | "right", label: string) => {
    if (value === null) {
      return (
        <div className={`flex items-center text-xs ${align === "left" ? "justify-end" : ""}`} style={{ color: INK_MUTED }}>
          not finalised
        </div>
      );
    }
    const pct = (value / max) * 100;
    const bar = (
      <div
        className="h-5"
        style={{
          width: `${pct}%`,
          minWidth: value > 0 ? 2 : 0,
          background: color,
          // 4px rounded data end, square at the centre baseline.
          borderRadius: align === "left" ? "4px 0 0 4px" : "0 4px 4px 0",
        }}
      />
    );
    const text = (
      <span className="shrink-0 px-1.5 text-sm tabular-nums">{fmt(value, decimals)}</span>
    );
    return (
      <div
        className={`flex items-center ${align === "left" ? "flex-row-reverse" : ""}`}
        title={`${label}: ${fmt(value, decimals)}`}
      >
        {bar}
        {text}
      </div>
    );
  };
  return (
    <div>
      <div className="mb-2 grid grid-cols-[1fr_3rem_1fr] text-sm font-medium" style={{ color: INK_SECONDARY }}>
        <span className="inline-flex items-center justify-end gap-1.5">
          Girls <span aria-hidden className="inline-block h-3 w-3 rounded-sm" style={{ background: GIRLS }} />
        </span>
        <span />
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden className="inline-block h-3 w-3 rounded-sm" style={{ background: BOYS }} />
          Boys
        </span>
      </div>
      <div className="space-y-1.5">
        {rows.map((r) => (
          <div key={r.yearGroup} className="grid grid-cols-[1fr_3rem_1fr] items-center">
            {side(r.girls, GIRLS, "left", `${yearLabel(r.yearGroup)} girls`)}
            <span className="text-center text-sm font-medium" style={{ color: INK_SECONDARY }}>
              {yearLabel(r.yearGroup)}
            </span>
            {side(r.boys, BOYS, "right", `${yearLabel(r.yearGroup)} boys`)}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Girls and boys columns per event, value on each cap. */
export function GenderColumns({
  groups,
}: {
  groups: { key: string; label: string; sub?: string; girls: number; boys: number }[];
}) {
  const max = Math.max(1, ...groups.flatMap((g) => [g.girls, g.boys]));
  const HEIGHT = 160;
  const column = (value: number, color: string, label: string) => (
    <div className="flex w-6 flex-col items-center justify-end" title={`${label}: ${fmt(value)}`}>
      <span className="mb-1 text-xs tabular-nums">{fmt(value)}</span>
      <div
        className="w-full"
        style={{ height: (value / max) * HEIGHT, background: color, borderRadius: "4px 4px 0 0" }}
      />
    </div>
  );
  return (
    <div>
      <GenderLegend />
      <div className="mt-3 overflow-x-auto">
        <div className="flex min-w-max items-end gap-6 border-b px-1" style={{ borderColor: "#c3c2b7", height: HEIGHT + 24 }}>
          {groups.map((g) => (
            <div key={g.key} className="flex items-end gap-0.5">
              {column(g.girls, GIRLS, `${g.label} girls`)}
              {column(g.boys, BOYS, `${g.label} boys`)}
            </div>
          ))}
        </div>
        <div className="flex min-w-max gap-6 px-1 pt-1.5">
          {groups.map((g) => (
            <div key={g.key} className="w-[3.125rem] text-center text-xs leading-tight">
              <div style={{ color: INK_SECONDARY }}>{g.label}</div>
              {g.sub && <div style={{ color: INK_MUTED }}>{g.sub}</div>}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A heatmap cell for a race count, shaded against the table's max. */
export function HeatCell({ cell, max, label }: { cell: RaceCell; max: number; label: string }) {
  const base = "h-8 min-w-[2rem] px-1 text-center text-sm tabular-nums";
  if (cell.state === "none") return <td className={base} title={`${label}: no race`} />;
  if (cell.state === "cancelled") {
    return (
      <td className={base} style={{ color: INK_MUTED }} title={`${label}: cancelled`}>
        ✕
      </td>
    );
  }
  if (cell.state === "open") {
    return (
      <td className={`${base} bg-gray-50`} style={{ color: INK_MUTED }} title={`${label}: not finalised yet`}>
        –
      </td>
    );
  }
  return <HeatNumber value={cell.count} max={max} label={label} />;
}

export function HeatNumber({ value, max, label }: { value: number; max: number; label: string }) {
  const base = "h-8 min-w-[2rem] px-1 text-center text-sm tabular-nums";
  if (value === 0) {
    return (
      <td className={base} style={{ color: INK_MUTED }} title={`${label}: 0`}>
        0
      </td>
    );
  }
  const step = Math.min(RAMP.length - 1, Math.round((value / Math.max(1, max)) * (RAMP.length - 1)));
  return (
    <td
      className={base}
      style={{
        background: RAMP[step],
        color: step >= FIRST_DARK_STEP ? "#ffffff" : "#0b0b0b",
        // 2px surface gap between neighbouring cells.
        boxShadow: "inset 0 0 0 1px #ffffff",
      }}
      title={`${label}: ${fmt(value)}`}
    >
      {fmt(value)}
    </td>
  );
}

export function HeatLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" style={{ color: INK_SECONDARY }}>
      <span className="inline-flex items-center gap-1">
        Fewer
        <span className="inline-flex">
          {RAMP.filter((_, i) => i % 3 === 0).map((c) => (
            <span key={c} className="inline-block h-3 w-4" style={{ background: c }} />
          ))}
        </span>
        More runners
      </span>
      <span>– not finalised</span>
      <span>✕ cancelled</span>
    </div>
  );
}

/** Tiny trend line: grey line, the latest event's dot in blue. */
export function Sparkline({ values, label }: { values: number[]; label: string }) {
  if (values.length < 2) return null;
  const W = 72;
  const H = 24;
  const PAD = 4;
  const max = Math.max(1, ...values);
  const x = (i: number) => PAD + (i * (W - 2 * PAD)) / (values.length - 1);
  const y = (v: number) => H - PAD - (v / max) * (H - 2 * PAD);
  const points = values.map((v, i) => `${x(i)},${y(v)}`).join(" ");
  const last = values.length - 1;
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}: ${values.join(", ")}`}>
      <title>{`${label}: ${values.join(" → ")}`}</title>
      <line x1={PAD} x2={W - PAD} y1={H - PAD} y2={H - PAD} stroke={GRID} strokeWidth={1} />
      <polyline points={points} fill="none" stroke={INK_MUTED} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(last)} cy={y(values[last])} r={4} fill={BOYS} stroke="#ffffff" strokeWidth={2} />
    </svg>
  );
}

/** "▼ −5 (−40%)" with a red marker and "Dropped" label when the school is flagged;
 * otherwise the plain change. The comparison only covers races finalised at both. */
export function ChangeCell({ change, previousLabel }: { change: SchoolChange | null; previousLabel?: string }) {
  if (!change) {
    return (
      <td className="px-2 text-right text-sm" style={{ color: INK_MUTED }} title="Nothing earlier to compare with">
        –
      </td>
    );
  }
  const diff = change.to - change.from;
  const pct = change.from > 0 ? Math.round((diff / change.from) * 100) : null;
  const text = `${diff > 0 ? "+" : diff < 0 ? "−" : ""}${Math.abs(diff)}${pct !== null && diff !== 0 ? ` (${pct > 0 ? "+" : "−"}${Math.abs(pct)}%)` : ""}`;
  const title = `${change.from} → ${change.to} runners${previousLabel ? ` vs ${previousLabel}` : ""}, over the ${change.comparedRaces} race${change.comparedRaces === 1 ? "" : "s"} finalised at both events`;
  return (
    <td className="whitespace-nowrap px-2 text-right text-sm tabular-nums" title={title}>
      {change.dropping ? (
        <span className="inline-flex items-center gap-1 font-medium">
          <span aria-hidden style={{ color: CRITICAL }}>▼</span>
          {text}
          <span className="rounded px-1 text-xs font-semibold text-white" style={{ background: CRITICAL }}>
            Dropped
          </span>
        </span>
      ) : (
        <span style={{ color: INK_SECONDARY }}>{text}</span>
      )}
    </td>
  );
}
