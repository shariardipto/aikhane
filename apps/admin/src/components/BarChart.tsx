/**
 * Single-series column chart.
 * Marks: <=24px columns, 4px rounded tops, square at the baseline, 2px gap minimum.
 * Hover/focus a column (the whole band is the hit target) for its value; a table view is one click away.
 */
import { useLayoutEffect, useRef, useState } from "react";
import { fmtCompact, fmtInt } from "../lib/format.ts";
import { Button, Table, Td, Th } from "./ui.tsx";

export interface BarDatum {
  key: string;
  /** Short axis label, e.g. "14:00". */
  label: string;
  /** Longer label for the tooltip/table, e.g. "10 Nov, 14:00–15:00". */
  fullLabel: string;
  value: number;
  /** Extra line in the tooltip/table, e.g. "3 errors". */
  detail?: string;
}

const HEIGHT = 220;
const M = { top: 12, right: 8, bottom: 24, left: 40 };

function niceMax(max: number): { top: number; step: number } {
  if (max <= 0) return { top: 4, step: 1 };
  const rough = max / 4;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag;
  const cleanStep = step < 1 ? 1 : step;
  return { top: Math.ceil(max / cleanStep) * cleanStep, step: cleanStep };
}

function columnPath(x: number, y: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}A${r},${r} 0 0 1 ${x + r},${y}H${x + w - r}A${r},${r} 0 0 1 ${x + w},${y + r}V${y + h}Z`;
}

export function BarChart({ data, valueName, ariaLabel }: { data: BarDatum[]; valueName: string; ariaLabel: string }) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [active, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    // Measure before first paint so the SVG never starts wider than its container.
    setWidth(Math.max(240, el.clientWidth));
    const ro = new ResizeObserver(([entry]) => entry && setWidth(Math.max(240, entry.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const plotW = width - M.left - M.right;
  const plotH = HEIGHT - M.top - M.bottom;
  const { top, step } = niceMax(Math.max(0, ...data.map((d) => d.value)));
  const ticks = Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step);
  const band = plotW / Math.max(1, data.length);
  const barW = Math.max(2, Math.min(24, band - 2));
  const y = (v: number) => M.top + plotH - (v / top) * plotH;
  // Show enough x labels to avoid collisions (~56px apart).
  const labelEvery = Math.max(1, Math.ceil(56 / band));
  const total = data.reduce((s, d) => s + d.value, 0);
  const activeDatum = active === null ? null : data[active];

  return (
    <div className="min-w-0">
      <div ref={wrapRef} className="relative w-full min-w-0" onPointerLeave={() => setActive(null)}>
        <svg width={width} height={HEIGHT} role="img" aria-label={ariaLabel} className="block select-none">
          {ticks.map((t) => (
            <g key={t}>
              <line
                x1={M.left}
                x2={width - M.right}
                y1={y(t)}
                y2={y(t)}
                stroke={t === 0 ? "var(--axis)" : "var(--grid)"}
                strokeWidth={1}
                shapeRendering="crispEdges"
              />
              <text x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--muted)" className="tabular">
                {fmtCompact(t)}
              </text>
            </g>
          ))}

          {data.map((d, i) => {
            const x = M.left + i * band + (band - barW) / 2;
            const h = (d.value / top) * plotH;
            const isActive = active === i;
            return (
              <g key={d.key}>
                {h > 0 && <path d={columnPath(x, y(d.value), barW, h)} fill="var(--accent)" opacity={active === null || isActive ? 1 : 0.55} />}
                {i % labelEvery === 0 && (
                  <text x={M.left + i * band + band / 2} y={HEIGHT - 6} textAnchor="middle" fontSize={11} fill="var(--muted)" className="tabular">
                    {d.label}
                  </text>
                )}
                {/* Hit target: the whole band, bigger than the mark. Keyboard-focusable too. */}
                <rect
                  x={M.left + i * band}
                  y={M.top}
                  width={band}
                  height={plotH}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${d.fullLabel}: ${fmtInt(d.value)} ${valueName}${d.detail ? `, ${d.detail}` : ""}`}
                  onPointerEnter={() => setActive(i)}
                  onFocus={() => setActive(i)}
                  onBlur={() => setActive(null)}
                  className="outline-none"
                />
              </g>
            );
          })}
        </svg>

        {activeDatum && active !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 rounded-lg border border-line bg-surface px-3 py-2 text-xs whitespace-nowrap shadow-lg"
            style={{
              // Pinned to the top of the plot and kept inside the chart's left/right edges.
              left: Math.min(Math.max(M.left + active * band + band / 2, 90), width - 90),
              transform: "translateX(-50%)",
            }}
          >
            <div className="text-sm font-semibold text-ink">
              {fmtInt(activeDatum.value)} <span className="font-normal text-ink-2">{valueName}</span>
            </div>
            <div className="text-ink-2">{activeDatum.fullLabel}</div>
            {activeDatum.detail && <div className="text-ink-2">{activeDatum.detail}</div>}
          </div>
        )}
        {total === 0 && <div className="absolute inset-0 flex items-center justify-center text-sm text-ink-2">No {valueName} in this period yet.</div>}
      </div>

      <div className="mt-2 flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => setShowTable((s) => !s)} aria-expanded={showTable}>
          {showTable ? "Hide table" : "Show as table"}
        </Button>
      </div>
      {showTable && (
        <Table>
          <thead>
            <tr>
              <Th>Time</Th>
              <Th className="text-right">{valueName[0]?.toUpperCase() + valueName.slice(1)}</Th>
              <Th>Details</Th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key}>
                <Td>{d.fullLabel}</Td>
                <Td className="tabular text-right">{fmtInt(d.value)}</Td>
                <Td className="text-ink-2">{d.detail ?? "–"}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </div>
  );
}
