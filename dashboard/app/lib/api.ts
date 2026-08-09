/** Typed client for the marketing-system API. Same-origin via next.config rewrites. */

export type ProviderMode = "live" | "mock";
export type Layer = "social" | "seo" | "ads" | "content" | "operations";

export interface ProviderStatus {
  key: string;
  name: string;
  layer: Layer;
  mode: ProviderMode;
  configured: boolean;
  detail: string;
}

export interface SystemStatus {
  env: string;
  core: {
    claude: { configured: boolean; model: string };
    queue: { backend: string; stats: Record<string, number> };
    memory: { records: number };
    database: { backend: string };
    webhookRoutes: string[];
  };
  layers: Record<Layer, ProviderStatus[]>;
  liveCount: number;
  totalCount: number;
}

export interface Kpi { label: string; value: number | null; unit: "count" | "currency" | "percent"; delta?: number; awaiting?: string; }
export interface Analytics {
  generatedAt: string;
  kpis: Kpi[];
  funnel: { stage: string; count: number }[];
  /** `metric` is null when the channel's adapter is not live — nothing measured it. */
  channels: { key: string; name: string; layer: string; mode: string; metric: number | null }[];
  timeseries: { label: string; contacts: number; activity: number; cumulative: number }[];
  bySource: { source: string; count: number }[];
  taskStats: Record<string, number>;
  memorySize: number;
  liveProviders: number;
  totalProviders: number;
}

export interface Task {
  id: string; type: string; status: string; attempts: number; maxAttempts: number;
  lastError: string | null; createdAt: string; updatedAt: string;
}

export interface EventRow { id: string; type: string; at: string; data: Record<string, unknown>; }

export interface OwnerReport {
  generatedAt: string; headline: string; narrative: string;
  metrics: Kpi[]; recommendedAction: string; mode: "live" | "mock";
}

export interface Agent { key: string; name: string; role: string; layer: string; systemPrompt: string; }

export interface Contact {
  id: string; name: string; email: string | null; phone: string | null;
  stage: "lead" | "prospect" | "customer" | "churned"; source: string;
  tags: string[]; createdAt: string; updatedAt: string;
}
export interface Review {
  id: string; author: string; rating: number; text: string;
  platform: string; respondedAt: string | null; createdAt: string;
}

// ── Approvals ────────────────────────────────────────────────
// Mirrors the server's Approval exactly. Content lives in `payload` because
// what a social post carries and what a review reply carries are not the same
// shape; the UI narrows it at the point of display.

export type ApprovalKind = "social_post" | "blog_post" | "review_reply" | "seo_page";
export type ApprovalStatus = "pending" | "approved" | "rejected" | "published" | "failed";

export interface ApiApproval {
  id: string;
  kind: ApprovalKind;
  channel: string;
  payload: Record<string, unknown>;
  status: ApprovalStatus;
  urgent: boolean;
  failureReason: string | null;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  publishedAt: string | null;
  externalRef: string | null;
}

export interface DecisionResult {
  ok: boolean;
  /**
   * False when the item had already been decided — a double tap, or two tabs
   * open. Not an error; the caller reconciles against `approval`.
   */
  changed: boolean;
  approval: ApiApproval;
}

export interface PortfolioSummary {
  businesses: Array<{ id: string; slug: string; name: string; status: "active" | "paused" }>;
  /** Keyed by business id. Always present for every business, 0 included. */
  pendingCounts: Record<string, number>;
  default: string;
}

/** Names the business a request is answered for. Omit for the default. */
function scopeHeaders(slug?: string): HeadersInit | undefined {
  return slug ? { "x-business-slug": slug } : undefined;
}

async function get<T>(path: string, slug?: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store", headers: scopeHeaders(slug) });
  if (!res.ok) throw new Error(`${path} → ${res.status}`);
  return res.json() as Promise<T>;
}

export const api = {
  status: () => get<SystemStatus>("/api/status"),
  analytics: () => get<Analytics>("/api/analytics"),
  report: () => get<OwnerReport>("/api/report"),
  tasks: () => get<{ tasks: Task[]; stats: Record<string, number> }>("/api/tasks"),
  events: () => get<{ events: EventRow[] }>("/api/events"),
  agents: () => get<{ agents: Agent[] }>("/api/agents"),
  contacts: () => get<{ contacts: Contact[] }>("/api/contacts"),
  reviews: () => get<{ reviews: Review[] }>("/api/reviews"),

  async action(type: string, payload: Record<string, unknown>): Promise<{ ok: boolean; task?: Task }> {
    const res = await fetch("/api/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, payload }),
    });
    return res.json();
  },

  async runNow(): Promise<{ ok: boolean; stats: Record<string, number> }> {
    const res = await fetch("/api/run", { method: "POST" });
    return res.json();
  },

  // ── Approvals ──────────────────────────────────────────────

  /** Every business plus how many items each has waiting. Counts only. */
  portfolio: () => get<PortfolioSummary>("/api/portfolio"),

  approvals: (slug: string, status?: ApprovalStatus) =>
    get<{ approvals: ApiApproval[] }>(
      `/api/approvals${status ? `?status=${status}` : ""}`,
      slug,
    ),

  /**
   * Record the owner's decision.
   *
   * Throws on a real failure so the caller can surface it — an approval that
   * silently did not save is the one outcome this whole gate exists to avoid.
   */
  async decide(slug: string, id: string, decision: "approved" | "rejected"): Promise<DecisionResult> {
    const res = await fetch(`/api/approvals/${encodeURIComponent(id)}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-business-slug": slug },
      body: JSON.stringify({ decision }),
    });
    if (!res.ok) throw new Error(`decide ${id} → ${res.status}`);
    return res.json() as Promise<DecisionResult>;
  },
};

export const LAYER_META: Record<Layer, { label: string; hue: string }> = {
  social: { label: "Social Media", hue: "var(--layer-social)" },
  seo: { label: "Local SEO", hue: "var(--layer-seo)" },
  ads: { label: "Ads", hue: "var(--layer-ads)" },
  content: { label: "Content", hue: "var(--layer-content)" },
  operations: { label: "Operations", hue: "var(--layer-operations)" },
};
