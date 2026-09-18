"use client";
/** Small shared pieces for the portfolio view. No business logic lives here. */
import { useEffect, useState } from "react";
import { HEALTH_COLOR, pct, type Business, type Health } from "../../lib/businesses";

/** Inline area sparkline. Pure SVG — no chart library, no layout shift. */
export function Sparkline({
  points, color, width = 120, height = 34, fill = true,
}: {
  points: readonly number[]; color: string; width?: number; height?: number; fill?: boolean;
}) {
  if (points.length < 2) return <div style={{ width, height }} />;

  const min = Math.min(...points);
  const max = Math.max(...points);
  const span = max - min || 1;
  const step = width / (points.length - 1);
  const y = (v: number) => height - 3 - ((v - min) / span) * (height - 6);

  const line = points.map((v, i) => `${i === 0 ? "M" : "L"}${(i * step).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${width},${height} L0,${height} Z`;
  const gid = `spark-${color.replace(/[^a-z0-9]/gi, "")}-${points.length}`;

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden style={{ display: "block", overflow: "visible" }}>
      {fill && (
        <>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.28" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#${gid})`} />
        </>
      )}
      <path d={line} fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={width} cy={y(points[points.length - 1])} r={2.6} fill={color} />
    </svg>
  );
}

/** Health indicator. Colour alone never carries the meaning — title + shape back it up. */
export function HealthDot({ health, size = 9 }: { health: Health; size?: number }) {
  const label = health === "ok" ? "Healthy" : health === "warn" ? "Needs attention" : "Problem";
  return (
    <span
      title={label}
      aria-label={label}
      role="img"
      className={health === "ok" ? "" : "pulse-soft"}
      style={{
        width: size, height: size, borderRadius: "50%", flex: "none", display: "inline-block",
        background: HEALTH_COLOR[health],
        boxShadow: `0 0 0 3px color-mix(in srgb, ${HEALTH_COLOR[health]} 18%, transparent)`,
      }}
    />
  );
}

/** Delta pill. Renders nothing at zero rather than a meaningless "+0%". */
export function DeltaPill({ delta, invert = false }: { delta: number; invert?: boolean }) {
  if (!delta) return null;
  const good = invert ? delta < 0 : delta > 0;
  return (
    <span
      className={good ? "delta-up" : "delta-down"}
      style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 2, whiteSpace: "nowrap" }}
    >
      <svg width={10} height={10} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round">
        {delta > 0 ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M19 12l-7 7-7-7" />}
      </svg>
      {pct(delta)}
    </span>
  );
}

/** The business's initial on its accent colour — its page avatar everywhere. */
export function BizMark({ business, size = 28, round = false }: { business: Business; size?: number; round?: boolean }) {
  return (
    <span
      aria-hidden
      style={{
        width: size, height: size, flex: "none", display: "inline-grid", placeItems: "center",
        borderRadius: round ? "50%" : Math.round(size * 0.3),
        background: `linear-gradient(145deg, color-mix(in srgb, var(${business.accent}) 80%, #fff), var(${business.accent}))`,
        color: "#0b0e14", fontWeight: 700, fontSize: Math.round(size * 0.48), lineHeight: 1,
      }}
    >
      {business.name.charAt(0).toUpperCase()}
    </span>
  );
}

/** Business tab used by the switcher. `all` is represented by a null business. */
export function BusinessTab({
  business, active, onClick, count,
}: {
  business: Business | null; active: boolean; onClick: () => void; count?: number;
}) {
  const accent = business ? `var(${business.accent})` : "var(--accent)";
  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      className="seg-btn"
      style={{ ["--seg-accent" as string]: accent }}
    >
      {business ? (
        <BizMark business={business} size={20} />
      ) : (
        <span aria-hidden style={{ display: "inline-flex", gap: 2 }}>
          {["--p2", "--p3", "--p4"].map((v) => (
            <span key={v} style={{ width: 5, height: 14, borderRadius: 3, background: `var(${v})` }} />
          ))}
        </span>
      )}
      {business ? business.short : "All businesses"}
      {business && <HealthDot health={business.health} size={6} />}
      {count !== undefined && count > 0 && <span className="count-pill">{count}</span>}
    </button>
  );
}

/** Counts up on mount so a number arriving feels like an event, not a repaint. */
export function useCountUp(target: number, duration = 750): number {
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (typeof window === "undefined") { setValue(target); return; }
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setValue(target); return; }
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      setValue(Math.round(target * (1 - Math.pow(1 - t, 3))));
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return value;
}
