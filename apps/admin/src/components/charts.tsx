/**
 * Dashboard charts. One system: thin marks, 4px rounded data ends on a square baseline, 2px gaps
 * between stacked segments, 2px lines, recessive grid. Series colours come from --s1…--s8 in a
 * fixed order; text stays in ink colours. Every chart has a hover tooltip and a table view.
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { fmtCompact } from "../lib/format.ts";
import { Button, cx, Table, Td, Th } from "./ui.tsx";

export const SERIES = ["var(--s1)", "var(--s2)", "var(--s3)", "var(--s4)", "var(--s5)", "var(--s6)", "var(--s7)", "var(--s8)"] as const;

export interface Series {
  key: string;
  name: string;
  color: string;
  values: Array<number | null>;
  /** Drawn as a dashed line over the bars/lines (e.g. the previous period). */
  overlay?: boolean;
}

export interface XLabel {
  label: string;
  fullLabel: string;
}

function useWidth(min = 240) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(Math.max(min, el.clientWidth));
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(min, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [min]);
  return { ref, width };
}

export function niceMax(max: number): { top: number; step: number } {
  if (!(max > 0)) return { top: 4, step: 1 };
  const rough = max / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag;
  return { top: Math.ceil(max / step) * step, step };
}

/** Column path: rounded 4px top, square at the baseline. */
function column(x: number, y: number, w: number, h: number, round: boolean) {
  if (h <= 0) return "";
  const r = round ? Math.min(4, w / 2, h) : 0;
  return `M${x},${y + h}V${y + r}${r ? `A${r},${r} 0 0 1 ${x + r},${y}` : ""}H${x + w - r}${r ? `A${r},${r} 0 0 1 ${x + w},${y + r}` : ""}V${y + h}Z`;
}

export function Legend({ items }: { items: Array<{ name: string; color: string; dashed?: boolean }> }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2" aria-label="Legend">
      {items.map((i) => (
        <li key={i.name} className="flex items-center gap-1.5">
          {i.dashed ? (
            <svg width="16" height="8" aria-hidden>
              <line x1="0" x2="16" y1="4" y2="4" stroke={i.color} strokeWidth="2" strokeDasharray="4 3" />
            </svg>
          ) : (
            <span className="inline-block size-2.5 rounded-sm" style={{ background: i.color }} aria-hidden />
          )}
          {i.name}
        </li>
      ))}
    </ul>
  );
}

function TableToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Button variant="ghost" size="sm" onClick={onToggle} aria-expanded={open}>
      {open ? "Hide table" : "Show as table"}
    </Button>
  );
}

const H = 220;
const M = { top: 12, right: 8, bottom: 24, left: 44 };

/**
 * Time series: `stacked` bars (series stacked bottom-up in order), or `line`s.
 * Overlay series are dashed lines on top (previous period).
 */
export function TimeChart({
  x,
  series,
  kind = "stacked",
  format = fmtCompact,
  ariaLabel,
  height = H,
  empty = "Nothing in this period.",
}: {
  x: XLabel[];
  series: Series[];
  kind?: "stacked" | "line";
  format?: (n: number) => string;
  ariaLabel: string;
  height?: number;
  empty?: string;
}) {
  const { ref, width } = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const main = series.filter((s) => !s.overlay);
  const over = series.filter((s) => s.overlay);
  const n = x.length;
  const plotW = width - M.left - M.right;
  const plotH = height - M.top - M.bottom;
  const totals = x.map((_, i) =>
    kind === "stacked" ? main.reduce((s, ser) => s + (ser.values[i] ?? 0), 0) : Math.max(0, ...main.map((ser) => ser.values[i] ?? 0)),
  );
  const overMax = Math.max(0, ...over.flatMap((s) => s.values.map((v) => v ?? 0)));
  const whole = series.every((s) => s.values.every((v) => v === null || Number.isInteger(v)));
  let { top, step } = niceMax(Math.max(...totals, overMax, 0));
  if (whole && step < 1) ((step = 1), (top = Math.max(1, Math.ceil(top))));
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const band = plotW / Math.max(1, n);
  const barW = Math.max(2, Math.min(28, band * 0.7));
  const y = (v: number) => M.top + plotH - (v / top) * plotH;
  const cx_ = (i: number) => M.left + i * band + band / 2;
  const labelEvery = Math.max(1, Math.ceil(64 / band));
  const hasData = series.some((s) => s.values.some((v) => (v ?? 0) > 0));
  const linePath = (values: Array<number | null>) =>
    values.reduce((d, v, i) => (v === null ? d : `${d}${d && values[i - 1] !== null ? "L" : "M"}${cx_(i).toFixed(1)},${y(v).toFixed(1)}`), "");

  return (
    <div className="min-w-0">
      {series.length > 1 && (
        <div className="mb-2">
          <Legend items={series.map((s) => ({ name: s.name, color: s.color, dashed: s.overlay }))} />
        </div>
      )}
      <div ref={ref} className="relative w-full min-w-0" onPointerLeave={() => setActive(null)}>
        <svg width={width} height={height} role="img" aria-label={ariaLabel} className="block select-none">
          {ticks.map((t) => (
            <g key={t}>
              <line x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} shapeRendering="crispEdges" />
              <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--muted)" className="tabular">
                {format(t)}
              </text>
            </g>
          ))}
          {active !== null && <line x1={cx_(active)} x2={cx_(active)} y1={M.top} y2={M.top + plotH} stroke="var(--axis)" strokeDasharray="3 3" />}
          {kind === "stacked" &&
            x.map((_, i) => {
              let base = 0;
              const xPos = cx_(i) - barW / 2;
              const visible = main.filter((s) => (s.values[i] ?? 0) > 0);
              return (
                <g key={i} opacity={active === null || active === i ? 1 : 0.6}>
                  {main.map((s) => {
                    const v = s.values[i] ?? 0;
                    if (v <= 0) return null;
                    const y0 = y(base + v);
                    const h = (v / top) * plotH;
                    base += v;
                    const isTop = visible.at(-1) === s;
                    return <path key={s.key} d={column(xPos, y0, barW, Math.max(0, h - (base - v > 0 ? 2 : 0)), isTop)} fill={s.color} />;
                  })}
                </g>
              );
            })}
          {kind === "line" &&
            main.map((s) => (
              <g key={s.key}>
                <path d={linePath(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                {n <= 40 &&
                  s.values.map((v, i) =>
                    v === null ? null : (
                      <circle key={i} cx={cx_(i)} cy={y(v)} r={active === i ? 4.5 : 3} fill={s.color} stroke="var(--surface)" strokeWidth={2} />
                    ),
                  )}
              </g>
            ))}
          {over.map((s) => (
            <path key={s.key} d={linePath(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray="5 4" strokeLinecap="round" />
          ))}
          {x.map((l, i) =>
            i % labelEvery === 0 ? (
              <text key={i} x={cx_(i)} y={height - 6} textAnchor="middle" fontSize={11} fill="var(--muted)" className="tabular">
                {l.label}
              </text>
            ) : null,
          )}
          {x.map((l, i) => (
            <rect
              key={i}
              x={M.left + i * band}
              y={M.top}
              width={band}
              height={plotH}
              fill="transparent"
              tabIndex={0}
              aria-label={`${l.fullLabel}: ${series.map((s) => `${s.name} ${s.values[i] === null ? "–" : format(s.values[i] ?? 0)}`).join(", ")}`}
              onPointerEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className="outline-none"
            />
          ))}
        </svg>
        {active !== null && x[active] && (
          <div
            className="pointer-events-none absolute top-0 z-10 min-w-40 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-lg"
            style={{ left: Math.min(Math.max(cx_(active), 100), width - 100), transform: "translateX(-50%)" }}
          >
            <div className="mb-1 font-medium whitespace-nowrap text-ink">{x[active]!.fullLabel}</div>
            {series.map((s) => (
              <div key={s.key} className="flex items-center justify-between gap-4 whitespace-nowrap">
                <span className="flex items-center gap-1.5 text-ink-2">
                  <span className="inline-block size-2 rounded-sm" style={{ background: s.color, opacity: s.overlay ? 0.6 : 1 }} aria-hidden />
                  {s.name}
                </span>
                <span className="tabular font-medium text-ink">{s.values[active] === null ? "–" : format(s.values[active] ?? 0)}</span>
              </div>
            ))}
          </div>
        )}
        {!hasData && <div className="absolute inset-0 flex items-center justify-center text-sm text-ink-2">{empty}</div>}
      </div>
      <div className="mt-1 flex justify-end">
        <TableToggle open={table} onToggle={() => setTable((t) => !t)} />
      </div>
      {table && (
        <Table>
          <thead>
            <tr>
              <Th>Period</Th>
              {series.map((s) => (
                <Th key={s.key} className="text-right">
                  {s.name}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {x.map((l, i) => (
              <tr key={i}>
                <Td>{l.fullLabel}</Td>
                {series.map((s) => (
                  <Td key={s.key} className="tabular text-right">
                    {s.values[i] === null ? "–" : format(s.values[i] ?? 0)}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

/** Ranked horizontal bars (HTML, so long names wrap). */
export function BarList({
  rows,
  format = fmtCompact,
  color = "var(--s1)",
  empty = "Nothing yet.",
}: {
  rows: Array<{ key: string; label: ReactNode; value: number; detail?: string; color?: string }>;
  format?: (n: number) => string;
  color?: string;
  empty?: string;
}) {
  const max = Math.max(0, ...rows.map((r) => r.value));
  if (!rows.length || max <= 0) return <p className="py-6 text-center text-sm text-ink-2">{empty}</p>;
  return (
    <ul className="flex flex-col gap-2.5">
      {rows.map((r) => (
        <li key={r.key} title={r.detail}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink">{r.label}</span>
            <span className="tabular shrink-0 text-ink-2">{format(r.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-surface-2" aria-hidden>
            <div className="h-2 rounded-full" style={{ width: `${Math.max(1.5, (r.value / max) * 100)}%`, background: r.color ?? color }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** One bar split into parts (a share of a whole), with a legend underneath. */
export function SplitBar({
  parts,
  format = fmtCompact,
}: {
  parts: Array<{ key: string; name: string; value: number; color: string }>;
  format?: (n: number) => string;
}) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  return (
    <div>
      <div
        className="flex h-3 w-full gap-0.5 overflow-hidden rounded-full bg-surface-2"
        role="img"
        aria-label={parts.map((p) => `${p.name}: ${format(p.value)}`).join(", ")}
      >
        {total > 0 &&
          parts
            .filter((p) => p.value > 0)
            .map((p) => <div key={p.key} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={`${p.name}: ${format(p.value)}`} />)}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-2">
        {parts.map((p) => (
          <li key={p.key} className="flex items-center gap-1.5">
            <span className="inline-block size-2.5 rounded-sm" style={{ background: p.color }} aria-hidden />
            {p.name} <span className="tabular text-ink">{format(p.value)}</span>
            {total > 0 && <span className="tabular">({Math.round((p.value / total) * 100)}%)</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A used / limit bar. Turns warning at 80% and critical at 95% (with words, not colour alone). */
export function Meter({
  used,
  limit,
  label,
  format = fmtCompact,
  small,
}: {
  used: number;
  limit: number;
  label?: ReactNode;
  format?: (n: number) => string;
  small?: boolean;
}) {
  const ratio = limit > 0 ? Math.min(1, used / limit) : 0;
  const tone = ratio >= 0.95 ? "var(--critical)" : ratio >= 0.8 ? "var(--warning)" : "var(--s1)";
  return (
    <div className="min-w-0">
      {label && (
        <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
          <span className="text-ink-2">{label}</span>
          <span className="tabular text-ink">
            {format(used)} / {format(limit)}{" "}
            <span className="text-ink-2">
              ({Math.round(ratio * 100)}%{ratio >= 0.95 ? ", almost out" : ratio >= 0.8 ? ", running low" : ""})
            </span>
          </span>
        </div>
      )}
      <div
        className={cx("w-full rounded-full bg-surface-2", small ? "h-1.5" : "h-2.5")}
        role="meter"
        aria-valuemin={0}
        aria-valuemax={limit}
        aria-valuenow={used}
        aria-label={typeof label === "string" ? label : "Usage"}
      >
        <div className={cx("rounded-full", small ? "h-1.5" : "h-2.5")} style={{ width: `${Math.max(ratio > 0 ? 1.5 : 0, ratio * 100)}%`, background: tone }} />
      </div>
    </div>
  );
}

export function Sparkline({
  values,
  color = "var(--s1)",
  width = 96,
  height = 28,
  label,
}: {
  values: number[];
  color?: string;
  width?: number;
  height?: number;
  label: string;
}) {
  if (values.length < 2 || values.every((v) => v === 0)) return <span className="text-xs text-muted">–</span>;
  const max = Math.max(...values, 1);
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * (width - 4) + 2).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`);
  return (
    <svg width={width} height={height} role="img" aria-label={label} className="block">
      <polyline points={pts.join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** 7×24 heatmap (Dhaka time), one hue: more = stronger. Values are averages per day. */
export function Heatmap({
  grid,
  format = (n: number) => fmtCompact(Math.round(n * 10) / 10),
  unit,
}: {
  grid: number[][];
  format?: (n: number) => string;
  unit: string;
}) {
  const [table, setTable] = useState(false);
  const [hover, setHover] = useState<{ d: number; h: number } | null>(null);
  const max = Math.max(0, ...grid.flat());
  // Saturday first: the Bangladesh week.
  const order = [6, 0, 1, 2, 3, 4, 5];
  const cell = (v: number) => (v <= 0 || max <= 0 ? "var(--surface-2)" : `color-mix(in oklab, var(--s1) ${Math.round(18 + (v / max) * 82)}%, var(--surface))`);
  return (
    <div className="min-w-0">
      <div className="overflow-x-auto">
        <div className="relative min-w-[560px]">
          <div className="grid gap-[2px]" style={{ gridTemplateColumns: "40px repeat(24, minmax(0, 1fr))" }} onPointerLeave={() => setHover(null)}>
            <div />
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="tabular text-center text-[10px] text-muted">
                {h % 3 === 0 ? String(h).padStart(2, "0") : ""}
              </div>
            ))}
            {order.map((d) => (
              <div key={d} className="contents">
                <div className="pr-1 text-right text-xs leading-6 text-ink-2">{DAYS[d]}</div>
                {grid[d]!.map((v, h) => (
                  <div
                    key={h}
                    className={cx("h-6 rounded-[3px]", hover?.d === d && hover.h === h && "ring-2 ring-ink")}
                    style={{ background: cell(v) }}
                    tabIndex={0}
                    aria-label={`${DAYS[d]} ${String(h).padStart(2, "0")}:00: ${format(v)} ${unit}`}
                    onPointerEnter={() => setHover({ d, h })}
                    onFocus={() => setHover({ d, h })}
                  />
                ))}
              </div>
            ))}
          </div>
          {hover && (
            <div className="pointer-events-none absolute -top-2 right-0 rounded-md border border-line bg-surface px-2 py-1 text-xs shadow">
              <span className="text-ink-2">
                {DAYS[hover.d]} {String(hover.h).padStart(2, "0")}:00–{String((hover.h + 1) % 24).padStart(2, "0")}:00
              </span>{" "}
              <span className="tabular font-medium text-ink">
                {format(grid[hover.d]![hover.h]!)} {unit}
              </span>
            </div>
          )}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-ink-2">
          Less
          <div className="flex gap-[2px]" aria-hidden>
            {[0, 0.25, 0.5, 0.75, 1].map((f) => (
              <span
                key={f}
                className="inline-block size-3 rounded-[3px]"
                style={{ background: f === 0 ? "var(--surface-2)" : `color-mix(in oklab, var(--s1) ${Math.round(18 + f * 82)}%, var(--surface))` }}
              />
            ))}
          </div>
          More · average per day, Dhaka time
        </div>
        <TableToggle open={table} onToggle={() => setTable((t) => !t)} />
      </div>
      {table && (
        <Table>
          <thead>
            <tr>
              <Th>Hour</Th>
              {order.map((d) => (
                <Th key={d} className="text-right">
                  {DAYS[d]}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 24 }, (_, h) => (
              <tr key={h}>
                <Td className="tabular">{String(h).padStart(2, "0")}:00</Td>
                {order.map((d) => (
                  <Td key={d} className="tabular text-right">
                    {format(grid[d]![h]!)}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}

/** Revenue → minus costs → net, as a waterfall. Values in one currency. */
export function Waterfall({
  steps,
  format,
}: {
  steps: Array<{ key: string; name: string; value: number; kind: "start" | "minus" | "total" }>;
  format: (n: number) => string;
}) {
  const { ref, width } = useWidth(260);
  const height = 200;
  const m = { top: 20, bottom: 28, left: 8, right: 8 };
  let run = 0;
  const bars = steps.map((s) => {
    if (s.kind === "start") {
      run = s.value;
      return { ...s, from: 0, to: s.value };
    }
    if (s.kind === "minus") {
      const from = run;
      run -= s.value;
      return { ...s, from, to: run };
    }
    return { ...s, from: 0, to: s.value };
  });
  const hi = Math.max(0, ...bars.flatMap((b) => [b.from, b.to]));
  const lo = Math.min(0, ...bars.flatMap((b) => [b.from, b.to]));
  const span = hi - lo || 1;
  const plotH = height - m.top - m.bottom;
  const yv = (v: number) => m.top + ((hi - v) / span) * plotH;
  const band = (width - m.left - m.right) / bars.length;
  const bw = Math.min(72, band * 0.6);
  return (
    <div ref={ref} className="w-full min-w-0">
      <svg width={width} height={height} role="img" aria-label={steps.map((s) => `${s.name} ${format(s.value)}`).join(", ")} className="block">
        <line x1={m.left} x2={width - m.right} y1={yv(0)} y2={yv(0)} stroke="var(--axis)" shapeRendering="crispEdges" />
        {bars.map((b, i) => {
          const x = m.left + i * band + (band - bw) / 2;
          const top = yv(Math.max(b.from, b.to));
          const h = Math.max(1, Math.abs(yv(b.from) - yv(b.to)));
          const fill = b.kind === "start" ? "var(--s3)" : b.kind === "minus" ? "var(--s2)" : b.to >= 0 ? "var(--s1)" : "var(--critical)";
          return (
            <g key={b.key}>
              <rect x={x} y={top} width={bw} height={h} rx={3} fill={fill} />
              <text x={x + bw / 2} y={top - 6} textAnchor="middle" fontSize={11} fill="var(--ink)" className="tabular">
                {b.kind === "minus" ? "−" : ""}
                {format(Math.abs(b.value))}
              </text>
              <text x={x + bw / 2} y={height - 8} textAnchor="middle" fontSize={11} fill="var(--ink-2)">
                {b.name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** A neutral share bar (no warning colours): this part of a whole. */
export function ShareBar({ value, total, color = "var(--s1)" }: { value: number; total: number; color?: string }) {
  const ratio = total > 0 ? value / total : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="h-1.5 flex-1 rounded-full bg-surface-2" aria-hidden>
        <div className="h-1.5 rounded-full" style={{ width: `${Math.max(ratio > 0 ? 2 : 0, ratio * 100)}%`, background: color }} />
      </div>
      <span className="tabular w-10 text-right text-xs text-ink-2">{Math.round(ratio * 100)}%</span>
    </div>
  );
}
