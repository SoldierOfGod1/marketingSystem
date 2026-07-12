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

export interface Kpi { label: string; value: number; unit: "count" | "currency" | "percent"; delta?: number; }
export interface Analytics {
  generatedAt: string;
  kpis: Kpi[];
  funnel: { stage: string; count: number }[];
  channels: { key: string; name: string; layer: string; mode: string; metric: number }[];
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

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" });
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
};

export const LAYER_META: Record<Layer, { label: string; hue: string }> = {
  social: { label: "Social Media", hue: "var(--layer-social)" },
  seo: { label: "Local SEO", hue: "var(--layer-seo)" },
  ads: { label: "Ads", hue: "var(--layer-ads)" },
  content: { label: "Content", hue: "var(--layer-content)" },
  operations: { label: "Operations", hue: "var(--layer-operations)" },
};
