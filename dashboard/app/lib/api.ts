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
export interface Campaign {
  id: string; name: string; platform: "meta-ads" | "google-ads"; objective: string;
  dailyBudget: number; status: "draft" | "active" | "paused" | "completed"; createdAt: string;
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
  /** When an approved post is due to go out. Null means it already went, or was not scheduled. */
  scheduledFor: string | null;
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

// ── Credentials ──────────────────────────────────────────────
// Metadata only. There is no endpoint that returns a stored secret and this
// client deliberately has no method that would call one.

export interface CredentialSummary {
  provider: string;
  connectedAt: string;
  rotatedAt: string | null;
}

export interface CredentialsResponse {
  /** False when the server has no CREDENTIAL_KEY — a setup state, not an error. */
  available: boolean;
  credentials: CredentialSummary[];
  reason?: string;
}

export interface YoutubeVideo {
  id: string; title: string; publishedAt: string; seconds: number; isShort: boolean;
  views: number; likes: number; comments: number;
}
export type YoutubeSnapshot =
  | { connected: false }
  | {
      connected: true;
      channel: { channelId: string; title: string; subscribers: number; views: number; videos: number };
      videos: YoutubeVideo[];
      fetchedAt: string;
    };

/** Toni's plan for one Short — the server turns it into the script. */
/** A maths "groups of" lesson, an English phonics one, or a science explainer. */
export type LessonPlan =
  | {
    kind: "groups"; name: string; place: string; item: string; container: string;
    groups: number; per: number; title: string; description: string; tags: string[];
  }
  | { kind: "phonics"; letter: string; title: string; description: string; tags: string[] }
  | {
    kind: "explainer"; question: string; emoji: string; hook: string;
    steps: Array<{ say: string; emoji: string; caption: string }>; wow: { say: string; emoji: string; caption: string };
    recap: string; title: string; description: string; tags: string[];
  };
export interface ToniScript { title: string; segments: Array<{ say: string }> }
export interface VideoResult {
  videoId: string; slug: string; kind: string; language: string; title: string; publishedAt: string;
  views: number; averageViewPercentage: number; averageViewSeconds: number; subscribersGained: number;
}
export interface ResultGroup { name: string; videos: number; averageViewPercentage: number; views: number }
/** server/src/core/toni/runStatus.ts */
export interface ToniRunStatus {
  at: string;
  ok: boolean;
  week?: string;
  planned: number;
  of: number;
  reconnect: boolean;
  problems: string[];
}

export interface PerformanceReport {
  at: string; videos: VideoResult[]; judged: number; byKind: ResultGroup[]; byLanguage: ResultGroup[]; subscribers: number;
}
export interface ToniBuild {
  slug: string; state: "building" | "done" | "failed"; log: string[]; error?: string;
  video: boolean; posted: { videoId: string; url: string } | null;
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

/** POST for Curiosity Chronicles; the server's own message on a failure, so it can be shown as-is. */
async function send<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-business-slug": "curiosity-chronicles" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({})) as { error?: unknown };
  if (!res.ok) throw new Error(typeof json.error === "string" ? json.error : `${path} → ${res.status}`);
  return json as T;
}

/** server/src/data/repos/agentRuns.ts */
export type KairoRunStatus = "running" | "succeeded" | "failed" | "cancelled";
export interface KairoRun {
  id: string; businessSlug: string; agent: string; goal: string;
  trigger: "owner" | "schedule"; status: KairoRunStatus; model: string;
  summary: string | null; error: string | null;
  inputTokens: number; outputTokens: number; costUsd: number;
  approvalIds: string[]; createdAt: string; finishedAt: string | null;
}
export interface KairoStep {
  seq: number; kind: "tool_call" | "tool_result" | "text" | "error";
  name: string | null; input: unknown; output: unknown; at: string;
}
export interface KairoStatus {
  name: string; enabled: boolean; configured: boolean; model: string;
  scheduleHours: number; maxRunUsd: number; maxDayUsd: number;
}

/** POST for Kairo, scoped to one business; the server's message on a failure. */
async function sendFor<T>(path: string, slug: string, body: unknown): Promise<T> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-business-slug": slug },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({})) as { error?: unknown };
  if (!res.ok) throw new Error(typeof json.error === "string" ? json.error : `${path} → ${res.status}`);
  return json as T;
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
  campaigns: () => get<{ campaigns: Campaign[] }>("/api/campaigns"),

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
  async decide(
    slug: string,
    id: string,
    decision: "approved" | "rejected",
    /** ISO timestamp. Omitted means publish now, on this tap. */
    scheduledFor?: string,
  ): Promise<DecisionResult> {
    const res = await fetch(`/api/approvals/${encodeURIComponent(id)}/decide`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-business-slug": slug },
      body: JSON.stringify(scheduledFor ? { decision, scheduledFor } : { decision }),
    });
    if (!res.ok) throw new Error(`decide ${id} → ${res.status}`);
    return res.json() as Promise<DecisionResult>;
  },

  /** Call off a schedule: the post returns to the queue for a fresh decision. */
  async unschedule(slug: string, id: string): Promise<DecisionResult> {
    const res = await fetch(`/api/approvals/${encodeURIComponent(id)}/unschedule`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-business-slug": slug },
    });
    if (!res.ok) throw new Error(`unschedule ${id} → ${res.status}`);
    return res.json() as Promise<DecisionResult>;
  },

  /**
   * Try a failed publish again.
   *
   * Safe to tap twice: the server checks the Page for the post before sending
   * anything, because a failed request can still have posted.
   */
  async retry(slug: string, id: string): Promise<DecisionResult> {
    const res = await fetch(`/api/approvals/${encodeURIComponent(id)}/retry`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-business-slug": slug },
    });
    if (!res.ok) throw new Error(`retry ${id} → ${res.status}`);
    return res.json() as Promise<DecisionResult>;
  },

  // ── Connected accounts ─────────────────────────────────────

  credentials: (slug: string) => get<CredentialsResponse>("/api/credentials", slug),

  // ── Toni, the Curiosity Chronicles studio ─────────────────

  toni: {
    plan: (idea: string, previous?: LessonPlan) =>
      send<{ plan: LessonPlan; script: ToniScript }>("/api/toni/plan", { idea, previous }),
    build: (plan: LessonPlan) => send<{ slug: string }>("/api/toni/build", { plan }),
    status: (slug: string) => get<ToniBuild>(`/api/toni/build/${encodeURIComponent(slug)}`, "curiosity-chronicles"),
    /** "slot" uploads it private and YouTube publishes it at the next slot (weekdays 15:30, weekends 09:00 SAST). */
    post: (slug: string, when: "now" | "slot") =>
      send<{ videoId: string; url: string; publishAt?: string }>(`/api/toni/post/${encodeURIComponent(slug)}`, { privacy: "public", when }),
    videoUrl: (slug: string) => `/api/toni/video/${encodeURIComponent(slug)}`,
    /** The last weekly report, or null before the first one. */
    performance: () => get<{ report: PerformanceReport | null }>("/api/toni/performance", "curiosity-chronicles"),
    /** How the last weekly run went, or null before the first one. */
    runStatus: () => get<{ status: ToniRunStatus | null }>("/api/toni/status", "curiosity-chronicles"),
    /** Reads YouTube now instead of waiting for Saturday. */
    refreshPerformance: () => send<{ report: PerformanceReport }>("/api/toni/performance", {}),
  },

  kairo: {
    status: () => get<{ kairo: KairoStatus }>("/api/kairo/status"),
    runsAll: (limit = 20) => get<{ runs: KairoRun[] }>(`/api/kairo/runs/all?limit=${limit}`),
    runs: (slug: string, limit = 20) => get<{ runs: KairoRun[] }>(`/api/kairo/runs?limit=${limit}`, slug),
    run: (slug: string, id: string) =>
      get<{ run: KairoRun; steps: KairoStep[] }>(`/api/kairo/runs/${encodeURIComponent(id)}`, slug),
    start: (slug: string, goal: string) => sendFor<{ run: KairoRun }>("/api/kairo/runs", slug, { goal }),
    cancel: (slug: string, id: string) =>
      sendFor<{ run: KairoRun }>(`/api/kairo/runs/${encodeURIComponent(id)}/cancel`, slug, {}),
  },

  /** The connected channel, read live. Throws with Google's reason on a refusal. */
  async youtube(slug: string, fresh = false): Promise<YoutubeSnapshot> {
    const res = await fetch(`/api/youtube${fresh ? "?fresh=1" : ""}`, { cache: "no-store", headers: scopeHeaders(slug) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((body as { error?: string }).error ?? `YouTube → ${res.status}`);
    return body as YoutubeSnapshot;
  },

  /**
   * Store or rotate one vendor secret for a business.
   *
   * The secret leaves the browser once, over the same-origin proxy, and is
   * never read back — the only way to change it afterwards is to send a new
   * one, which is the intended shape.
   */
  async connect(slug: string, provider: string, secret: string): Promise<void> {
    const res = await fetch("/api/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-business-slug": slug },
      body: JSON.stringify({ provider, secret }),
    });
    if (!res.ok) {
      // Surface the server's reason (missing CREDENTIAL_KEY, bad provider)
      // rather than a bare status — this is a setup flow and the reason is
      // the whole point.
      const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
      const reason = typeof body?.error === "string" ? body.error : `HTTP ${res.status}`;
      throw new Error(reason);
    }
  },

  /**
   * Begin a Google connection and return the consent URL.
   *
   * The server returns a URL rather than a redirect because this call is made
   * by fetch(); the caller navigates the browser to it. The refresh token is
   * minted by Google and written straight to the vault by the callback, so it
   * never passes through the browser at all.
   */
  async startGoogleConnect(
    slug: string,
    input: { ga4PropertyId?: string; gscSiteUrl?: string; youtubeChannelId?: string },
  ): Promise<string> {
    const res = await fetch("/api/oauth/google/start", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-business-slug": slug },
      body: JSON.stringify(input),
    });
    const body = (await res.json().catch(() => null)) as { url?: string; error?: unknown } | null;
    if (!res.ok || !body?.url) {
      const reason = typeof body?.error === "string" ? body.error : `HTTP ${res.status}`;
      throw new Error(reason);
    }
    return body.url;
  },

  async disconnect(slug: string, provider: string): Promise<void> {
    const res = await fetch(`/api/credentials/${encodeURIComponent(provider)}/disconnect`, {
      method: "POST",
      headers: { "x-business-slug": slug },
    });
    if (!res.ok) throw new Error(`disconnect ${provider} → ${res.status}`);
  },
};

export const LAYER_META: Record<Layer, { label: string; hue: string }> = {
  social: { label: "Social Media", hue: "var(--layer-social)" },
  seo: { label: "Local SEO", hue: "var(--layer-seo)" },
  ads: { label: "Ads", hue: "var(--layer-ads)" },
  content: { label: "Content", hue: "var(--layer-content)" },
  operations: { label: "Operations", hue: "var(--layer-operations)" },
};
