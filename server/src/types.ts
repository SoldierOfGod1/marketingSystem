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
  | "operations";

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
