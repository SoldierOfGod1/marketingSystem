"use client";
import { useEffect, useRef, useState } from "react";

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Show a number, and tween it only when it actually changes.
 *
 * The first render shows the real value straight away: this dashboard is opened many
 * times a day, and counting up from zero on every visit is noise, not information.
 * When a refresh brings a new value, it tweens from the old one (ease-out cubic) so the
 * eye catches what moved. Under reduced motion it jumps. Returns a locale-formatted string.
 */
export function useCountUp(target: number, duration = 600, decimals = 0): string {
  const [val, setVal] = useState(target);
  const previous = useRef(target);
  const raf = useRef<number>();

  useEffect(() => {
    const from = previous.current;
    previous.current = target;
    if (from === target || prefersReducedMotion()) {
      setVal(target);
      return;
    }
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setVal(from + (target - from) * eased);
      if (t < 1) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => { if (raf.current) cancelAnimationFrame(raf.current); };
  }, [target, duration]);

  return val.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/** True for ~1s after `value` changes (never on first render). Drives the `.value-changed` tint. */
export function useChanged(value: unknown): boolean {
  const [changed, setChanged] = useState(false);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setChanged(true);
    const t = setTimeout(() => setChanged(false), 900);
    return () => clearTimeout(t);
  }, [value]);
  return changed;
}
