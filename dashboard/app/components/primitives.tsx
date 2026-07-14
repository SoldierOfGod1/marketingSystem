import type { ReactNode } from "react";

export function Panel({
  title, right, children, className = "", pad = true,
}: {
  title?: string; right?: ReactNode; children: ReactNode; className?: string; pad?: boolean;
}) {
  return (
    <section className={`panel ${className}`} style={{ padding: pad ? "18px 20px" : 0 }}>
      {(title || right) && (
        <div className="between" style={{ marginBottom: 16 }}>
          {title && <h3 className="panel-title">{title}</h3>}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function Delta({ delta }: { delta?: number }) {
  if (delta === undefined || delta === 0) return null;
  const up = delta > 0;
  return (
    <span className={up ? "delta-up" : "delta-down"} style={{ fontSize: 12, display: "inline-flex", alignItems: "center", gap: 3 }}>
      {(up ? "+" : "") + (delta * 100).toFixed(2)}%
      <svg width={11} height={11} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
        {up ? <path d="M7 17L17 7M9 7h8v8" /> : <path d="M7 7l10 10M9 17h8V9" />}
      </svg>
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
  return <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 14 }}>{children}</div>;
}

export function Empty({ icon, title, message }: { icon?: string; title: string; message?: string }) {
  return (
    <div style={{ textAlign: "center", padding: "36px 16px" }}>
      {icon && <div style={{ fontSize: 26, marginBottom: 6, opacity: 0.7 }} aria-hidden>{icon}</div>}
      <div style={{ fontWeight: 600, fontSize: 13.5 }}>{title}</div>
      {message && <div className="muted" style={{ fontSize: 12.5, marginTop: 3 }}>{message}</div>}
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
