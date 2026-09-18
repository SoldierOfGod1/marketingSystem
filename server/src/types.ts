/**
 * Shared domain types for the Claude AI Marketing System.
 *
 * These types are the contract every layer builds against:
 *   Core / Orchestration → Channels (Social, SEO, Ads, Content) → Operations → Reporting
 */

// ─────────────────────────────────────────────────────────────
// Provider layer
// ─────────────────────────────────────────────────────────────

/** The layer of the tech-stack diagram a provider belongs to. */
export type ProviderLayer =
  | "social"
  | "seo"
  | "ads"
  | "content"
  | "operations"
  // Measurement, not marketing. GA4 and Search Console tell you what happened;
  // they do not act. Filing them under "seo" would put a read-only source in a
  // layer that publishes.
  | "analytics";

/** Health/credential status of a single integration. */
export type ProviderMode = "live" | "mock";

export interface ProviderStatus {
  key: string;
  name: string;
  layer: ProviderLayer;
  mode: ProviderMode;
  /** True when real credentials are configured and the adapter can hit the vendor API. */
  configured: boolean;
  /** Human-readable note surfaced on the dashboard (e.g. which env var is missing). */
  detail: string;
}

/** Envelope returned by every provider action. Never throws across the boundary. */
export interface ProviderResult<T = unknown> {
  ok: boolean;
  provider: string;
  action: string;
  mode: ProviderMode;
  data: T | null;
  error: string | null;
  /** Vendor-native id (post id, campaign id, message sid, …) when applicable. */
  externalId?: string;
  latencyMs: number;
  at: string; // ISO 8601
}

// ─────────────────────────────────────────────────────────────
// Marketing domain
// ─────────────────────────────────────────────────────────────

/**
 * A tenant. Every CRM record belongs to exactly one.
 *
 * There is no "global" business and no nullable business_id — that is what
 * keeps one business's data out of another's dashboard.
 */
export interface Business {
  id: string;
  /** URL-safe unique key, e.g. "expressbnb". Matches businesses/{slug}/. */
  slug: string;
  name: string;
  /** IANA timezone, e.g. "Africa/Johannesburg". */
  timezone: string;
  status: "active" | "paused";
  createdAt: string;
  updatedAt: string;
}

export type NewBusiness = Pick<Business, "name" | "slug"> &
  Partial<Pick<Business, "timezone" | "status">>;

export type Channel =
  | "meta"
  | "instagram"
  | "tiktok"
  | "youtube"
  | "buffer"
  | "wordpress"
  | "sms"
  | "email";

export interface ContentDraft {
  id: string;
  title: string;
  body: string;
  channel: Channel;
  tags: string[];
  createdAt: string;
  source: "ai-writer" | "manual";
}

export interface Contact {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  stage: "lead" | "prospect" | "customer" | "churned";
  source: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export interface Review {
  id: string;
  author: string;
  rating: number; // 1..5
  text: string;
  platform: "google" | "meta" | "other";
  respondedAt: string | null;
  createdAt: string;
}

export interface Campaign {
  id: string;
  name: string;
  platform: "meta-ads" | "google-ads";
  objective: string;
  dailyBudget: number;
  status: "draft" | "active" | "paused" | "completed";
  createdAt: string;
}

// ─────────────────────────────────────────────────────────────
// Approvals — the autonomy gate
// ─────────────────────────────────────────────────────────────

/** What is waiting to be approved. */
export type ApprovalKind = "social_post" | "blog_post" | "review_reply" | "seo_page";

/**
 * Where an approval is in its life.
 *
 * `rejected` and `published` are terminal. `failed` is not — a publish that
 * failed because a site was down is requeueable once the site is back.
 */
export type ApprovalStatus = "pending" | "approved" | "rejected" | "published" | "failed";

export interface Approval {
  id: string;
  kind: ApprovalKind;
  /** Where it would publish: "instagram", "wordpress", "google", … */
  channel: string;
  /** Kind-specific content: title, excerpt, body, rating, … */
  payload: Record<string, unknown>;
  status: ApprovalStatus;
  /** Sorts above age in the queue regardless of when it arrived. */
  urgent: boolean;
  /** Why a publish failed, or why an approved item was sent back to the queue. */
  failureReason: string | null;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  publishedAt: string | null;
  /** Vendor-native id of the published artifact — the rollback handle. */
  externalRef: string | null;
  /** When an approved post should go out. Null means "on approval". */
  scheduledFor: string | null;
}

/**
 * The result of attempting a status transition.
 *
 * `changed: false` means the transition was refused because the row was not in
 * the expected state — a second approve tap, or a publish callback arriving
 * twice. The caller gets the current row back rather than an error, because
 * neither of those is a fault; they are the normal consequence of a queue that
 * a human and a retrying worker both touch.
 */
export interface TransitionResult {
  approval: Approval;
  changed: boolean;
}

// ─────────────────────────────────────────────────────────────
// Orchestration
// ─────────────────────────────────────────────────────────────

export type TaskType =
  | "publish-social"
  | "generate-content"
  | "sync-reviews"
  | "respond-review"
  | "send-sms"
  | "send-email"
  | "launch-ad"
  | "generate-report"
  | "ingest-metrics"
  | "webhook";

export type TaskStatus = "queued" | "running" | "succeeded" | "failed" | "dead";

export interface Task<P = Record<string, unknown>> {
  id: string;
  type: TaskType;
  payload: P;
  status: TaskStatus;
  attempts: number;
  maxAttempts: number;
  lastError: string | null;
  result: unknown | null;
  createdAt: string;
  updatedAt: string;
  /** ISO timestamp; when set in the future the task is scheduled, not immediate. */
  runAfter: string;
}

export interface MemoryRecord {
  id: string;
  kind: "insight" | "action" | "context" | "report";
  text: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AgentDefinition {
  key: string;
  name: string;
  role: string;
  /** Layer this Claude agent operates in. */
  layer: ProviderLayer | "core";
  systemPrompt: string;
}

/** A row in the activity feed that backs analytics and the dashboard. */
export interface EventRecord {
  id: string;
  type: string;
  at: string;
  data: Record<string, unknown>;
}
