"use client";
/**
 * The "⋯" on a KPI card. Opens a small note on where the number comes from —
 * the one thing worth knowing about a figure before trusting it.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { IconDots } from "./icons";

export function KpiMenu({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);

  // Close on outside click or Escape, like any other menu.
  useEffect(() => {
    const close = (e: Event) => {
      const el = ref.current;
      if (!el?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !el.contains(e.target as Node)) el.open = false;
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  return (
    <details className="menu" ref={ref}>
      <summary aria-label={`About ${label}`}><IconDots width={16} height={16} /></summary>
      <div className="menu-pop" role="note">
        <div style={{ fontWeight: 600, color: "var(--text)", marginBottom: 3 }}>{label}</div>
        {children}
      </div>
    </details>
  );
}
