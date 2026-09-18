import type { ReactNode } from "react";

export function Panel({
  title, right, children, className = "", pad = true, id,
}: {
  title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; pad?: boolean; id?: string;
}) {
  return (
    <section id={id} className={`panel ${className}`} style={{ padding: pad ? "20px 22px" : 0, minWidth: 0 }}>
      {(title || right) && (
        <div className="between" style={{ marginBottom: 18, flexWrap: "wrap", rowGap: 8 }}>
          {title && <h3 className="panel-title">{title}</h3>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

/** Trend pill. Renders only for a real, non-zero delta — never a placeholder. */
export function Delta({ delta }: { delta?: number }) {
  if (delta === undefined || delta === null || delta === 0 || !Number.isFinite(delta)) return null;
  const up = delta > 0;
  return (
    <span className={`trend ${up ? "up" : "down"}`}>
      <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {up ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M19 12l-7 7-7-7" />}
      </svg>
      {Math.abs(delta * 100).toFixed(2)}%
    </span>
  );
}

const AVATAR_TINTS = ["--p1", "--p2", "--p3", "--p4", "--p5", "--p6"];
export function Avatar({ name, size = 30 }: { name: string; size?: number }) {
  const initials = name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const tint = AVATAR_TINTS[name.charCodeAt(0) % AVATAR_TINTS.length];
  return (
    <span
      aria-hidden
      style={{
        width: size, height: size, borderRadius: "50%", flex: "none",
        display: "grid", placeItems: "center",
        background: `var(${tint})`, color: "var(--ink-on-tint)",
        fontSize: size * 0.38, fontWeight: 700,
      }}
    >
      {initials}
    </span>
  );
}

export function Badge({ label, cls }: { label: string; cls: string }) {
  return <span className={`badge ${cls}`} style={{ textTransform: "capitalize" }}>{label}</span>;
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <h2 style={{ fontSize: 19, fontWeight: 600, letterSpacing: "-0.02em", marginBottom: 16 }}>{children}</h2>;
}

export function Empty({ icon, title, message, action }: { icon?: ReactNode; title: string; message?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon && <div className="empty-icon" aria-hidden>{icon}</div>}
      <div style={{ fontWeight: 600, fontSize: 14 }}>{title}</div>
      {message && <div className="muted" style={{ fontSize: 12.5, maxWidth: 380, lineHeight: 1.5 }}>{message}</div>}
      {action && <div style={{ marginTop: 10 }}>{action}</div>}
    </div>
  );
}

export function Skeleton({ h = 60, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} />;
}

export function fmt(value: number, unit: "count" | "currency" | "percent"): string {
  if (unit === "currency") return "$" + value.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (unit === "percent") return value.toFixed(1) + "%";
  return value.toLocaleString();
}

export function timeAgo(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}
