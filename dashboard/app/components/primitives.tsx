import type { ReactNode } from "react";

export function Card({
  title,
  right,
  children,
  className = "",
  pad = 22,
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  pad?: number;
}) {
  return (
    <section className={`card ${className}`} style={{ padding: pad }}>
      {(title || right) && (
        <div className="between" style={{ marginBottom: 16 }}>
          {title && (
            <h3 className="card-title">
              <span className="title-dot" />
              {title}
            </h3>
          )}
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="section-label">{children}</div>;
}

export function Badge({ label, cls }: { label: string; cls: string }) {
  return <span className={`badge ${cls}`}>{label}</span>;
}

export function Empty({ icon, title, message }: { icon?: string; title: string; message?: string }) {
  return (
    <div style={{ textAlign: "center", padding: "44px 20px" }}>
      {icon && <div style={{ fontSize: 30, marginBottom: 8, opacity: 0.7 }} aria-hidden>{icon}</div>}
      <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
      {message && <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>{message}</div>}
    </div>
  );
}

export function fmt(value: number, unit: "count" | "currency" | "percent"): string {
  if (unit === "currency") return "$" + value.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (unit === "percent") return value.toFixed(1) + "%";
  return value.toLocaleString();
}

export function Delta({ delta }: { delta?: number }) {
  if (delta === undefined || delta === 0) return null;
  const up = delta > 0;
  return (
    <span className="mono tnum" style={{ fontSize: 12.5, fontWeight: 700, color: up ? "var(--green)" : "var(--red)" }}>
      {up ? "▲" : "▼"} {Math.abs(delta * 100).toFixed(0)}%
    </span>
  );
}

export function Skeleton({ h = 60, w = "100%" }: { h?: number; w?: number | string }) {
  return <div className="skeleton" style={{ height: h, width: w }} />;
}

export function SkeletonCard({ h = 120 }: { h?: number }) {
  return <div className="card" style={{ padding: 20 }}><Skeleton h={h} /></div>;
}
