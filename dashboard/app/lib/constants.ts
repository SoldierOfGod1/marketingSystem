/** Single source of truth for status → badge/color mappings. No hardcoding in components. */
import type { Layer } from "./api";

/** Task status → badge class. */
export const TASK_BADGE: Record<string, string> = {
  queued: "b-blue",
  running: "b-amber",
  succeeded: "b-green",
  failed: "b-orange",
  dead: "b-red",
};

/** CRM contact stage → badge class. */
export const STAGE_BADGE: Record<string, string> = {
  lead: "b-blue",
  prospect: "b-purple",
  customer: "b-green",
  churned: "b-grey",
};

/** Provider mode → badge class. */
export const MODE_BADGE: Record<string, string> = {
  live: "b-green",
  mock: "b-amber",
};

/** Per-layer accent (maps to a CSS var) + label + nav icon key. */
export const LAYER_META: Record<Layer, { label: string; varName: string; icon: string }> = {
  social: { label: "Social Media", varName: "--purple", icon: "share" },
  seo: { label: "Local SEO", varName: "--green", icon: "pin" },
  ads: { label: "Ads", varName: "--amber", icon: "megaphone" },
  content: { label: "Content", varName: "--c2", icon: "pen" },
  operations: { label: "Operations", varName: "--teal", icon: "inbox" },
};

/** CSS var color for a chart series by key. */
export const cssVar = (name: string): string =>
  typeof window !== "undefined"
    ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#4A9EFF"
    : "#4A9EFF";
