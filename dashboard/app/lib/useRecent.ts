/**
 * Tracks which sections the owner actually opened, so the sidebar's
 * "Recently" tab lists real history instead of repeating Favorites.
 *
 * Persisted in localStorage: across a day of testing, the useful list is the
 * one that survives a refresh.
 */
import { useCallback, useEffect, useState } from "react";

const KEY = "ms.recentSections";
const MAX = 5;

function read(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    // Anything can be in localStorage — a stale shape must not crash the shell.
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string").slice(0, MAX) : [];
  } catch {
    return [];
  }
}

export function useRecent(): { recent: string[]; visit: (id: string) => void } {
  const [recent, setRecent] = useState<string[]>([]);

  // Read after mount, not during render: the server has no localStorage and a
  // first paint that disagrees with the client is a hydration mismatch.
  useEffect(() => setRecent(read()), []);

  const visit = useCallback((id: string) => {
    setRecent((prev) => {
      const next = [id, ...prev.filter((v) => v !== id)].slice(0, MAX);
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // Private mode or a full quota — the in-memory list still works.
      }
      return next;
    });
  }, []);

  return { recent, visit };
}
