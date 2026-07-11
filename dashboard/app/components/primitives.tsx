import type { ReactNode } from "react";
import type { ProviderMode } from "../lib/api";

export function ModePill({ mode }: { mode: ProviderMode | string }) {
  const live = mode === "live";
  return (
    <span className={`pill ${live ? "pill-live" : "pill-mock"}`}>
      <span className={`dot ${live ? "dot-live" : "dot-mock"}`} />
      {live ? "Live" : "Mock"}
    </span>
  );
}

export function Section({
  title,
  subtitle,
  icon,
  action,
  children,
}: {
  title: string;
  subtitle?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="card">
      <div className="between card-pad" style={{ borderBottom: "1px solid var(--border)" }}>
        <div className="row" style={{ gap: 12 }}>
          {icon && (
            <span
              aria-hidden
              className="row"
              style={{
                width: 34,
                height: 34,
                borderRadius: 9,
                justifyContent: "center",
                background: "var(--surface-3)",
                color: "var(--accent)",
              }}
            >
              {icon}
            </span>
          )}
          <div>
            <h3 style={{ fontSize: 15 }}>{title}</h3>
            {subtitle && <div className="dim" style={{ fontSize: 12.5 }}>{subtitle}</div>}
          </div>
        </div>
        {action}
      </div>
      <div className="card-pad">{children}</div>
    </section>
  );
}

export function Empty({ label }: { label: string }) {
  return (
    <div
      className="dim"
      style={{ padding: "26px 8px", textAlign: "center", fontSize: 13.5 }}
    >
      {label}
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
    <span
      className="tnum"
      style={{ fontSize: 12.5, fontWeight: 650, color: up ? "var(--live)" : "var(--danger)" }}
    >
      {up ? "▲" : "▼"} {Math.abs(delta * 100).toFixed(0)}%
    </span>
  );
}
