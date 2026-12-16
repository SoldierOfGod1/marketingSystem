/**
 * The businesses this platform runs.
 *
 * Identity and shape only — names, models, accent colours, which metric each
 * business is actually judged on. There are deliberately no numbers in this
 * file: everything measurable comes from the API, and anything not yet
 * connected renders as blank with an instruction rather than as a figure.
 * Every field here has a real counterpart in `businesses/{slug}/business.json`.
 */

export type BusinessSlug = "expressbnb" | "novavida" | "dripfontein" | "curiosity-chronicles" | "woefbox" | "maison-aurelle";
export type Health = "ok" | "warn" | "down";
export type SourceMode = "live" | "mock" | "missing";

/** What a business is measured on. A booking is not a lead is not an order is not a subscriber. */
export type PrimaryMetric = "bookings" | "leads" | "orders" | "subscribers";

export interface Business {
  slug: BusinessSlug;
  name: string;
  short: string;
  tagline: string;
  model: string;
  url: string;
  /** CSS custom property holding this business's accent colour. */
  accent: string;
  currency: "ZAR";
  primaryMetric: PrimaryMetric;
  primaryMetricLabel: string;
  health: Health;
  /** One-line reason the health dot is not green. */
  healthNote?: string;
  /** The "UC…" id, for businesses that run a YouTube channel. */
  youtubeChannelId?: string;
}

export interface PostMedia {
  type: "image" | "video";
  /** Same-origin URL, served through the API proxy. */
  url: string;
  alt?: string;
}

export interface Approval {
  id: string;
  business: BusinessSlug;
  kind: "social_post" | "blog_post" | "review_reply" | "seo_page";
  channel: string;
  title: string;
  excerpt: string;
  /** The full text that will be published, for social posts. */
  body?: string;
  link?: string;
  /** Notes for the reviewer. Never published. */
  notes?: string;
  /** Images / video that publish with the post, in order. */
  media?: readonly PostMedia[];
  createdAt: string;
  /** Set on review replies so low-star fires surface first. */
  rating?: number;
  urgent?: boolean;
  /** Server-side truth. Defaults to pending when a caller omits it. */
  status?: "pending" | "approved" | "rejected" | "published" | "failed";
  /** Why a publish failed, or why an approved item came back to the queue. */
  failureReason?: string | null;
  /** When an approved post is due to go out, if it was scheduled. */
  scheduledFor?: string | null;
}

/**
 * Maps one live approval onto the shape this view renders.
 *
 * The server keeps content in an untyped `payload` because a social post and a
 * review reply do not carry the same fields. Narrowing happens here, once, with
 * a visible fallback rather than a blank cell — a draft that renders as an
 * empty row is indistinguishable from no draft at all.
 */
export function toUiApproval(
  row: {
    id: string; kind: Approval["kind"]; channel: string; urgent: boolean;
    createdAt: string; payload: Record<string, unknown>;
    status: NonNullable<Approval["status"]>; failureReason: string | null;
    scheduledFor?: string | null;
  },
  business: BusinessSlug,
): Approval {
  const str = (key: string): string | undefined => {
    const value = row.payload[key];
    return typeof value === "string" && value.trim() ? value : undefined;
  };
  const rating = row.payload.rating;

  return {
    id: row.id,
    business,
    kind: row.kind,
    channel: row.channel,
    title: str("title") ?? "(untitled draft)",
    excerpt: str("excerpt") ?? str("body")?.slice(0, 180) ?? "",
    body: str("message") ?? str("body"),
    link: str("link"),
    notes: str("notes"),
    media: toMedia(row.payload.media, business),
    createdAt: row.createdAt,
    rating: typeof rating === "number" ? rating : undefined,
    urgent: row.urgent,
    status: row.status,
    failureReason: row.failureReason,
    scheduledFor: row.scheduledFor ?? null,
  };
}

/** Payload media entries are `{ type, file, alt? }`; anything else is dropped. */
function toMedia(raw: unknown, business: BusinessSlug): PostMedia[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.flatMap((m): PostMedia[] => {
    if (!m || typeof m !== "object") return [];
    const { type, file, alt } = m as Record<string, unknown>;
    if ((type !== "image" && type !== "video") || typeof file !== "string" || !file) return [];
    return [{
      type,
      url: `/api/media/${business}/${encodeURIComponent(file)}`,
      alt: typeof alt === "string" ? alt : undefined,
    }];
  });
  return out.length > 0 ? out : undefined;
}

export interface SourceStatus {
  id: string;
  label: string;
  detail: string;
  perBusiness: Record<BusinessSlug, SourceMode>;
  /** Free unless stated. Shown so cost is never a surprise. */
  cost?: string;
}

export const BUSINESSES: readonly Business[] = [
  {
    slug: "expressbnb",
    name: "Express BNB",
    short: "ExpressBNB",
    tagline: "Travelling made easy",
    model: "Travel marketplace",
    url: "https://www.expressbnb.co.za/",
    accent: "--p2",
    currency: "ZAR",
    primaryMetric: "bookings",
    primaryMetricLabel: "Bookings",
    health: "ok",
  },
  {
    slug: "novavida",
    name: "NovaVida Business Solutions",
    short: "NovaVida",
    tagline: "Websites, automation, marketing, ecommerce, CRM, portals",
    model: "B2B consultancy",
    url: "https://novavidabusinesssolutions.co.za/",
    accent: "--p3",
    currency: "ZAR",
    primaryMetric: "leads",
    primaryMetricLabel: "Leads",
    health: "down",
    healthNote: "Site serves empty HTML to search crawlers — not indexable",
  },
  {
    slug: "dripfontein",
    name: "Dripfontein",
    short: "Dripfontein",
    tagline: "Fashion Fades, Drip is Forever",
    model: "DTC streetwear",
    url: "https://www.dripfontein.co.za/",
    accent: "--p4",
    currency: "ZAR",
    primaryMetric: "orders",
    primaryMetricLabel: "Orders",
    health: "warn",
    healthNote: "Thin product copy and almost no blog — little for search to index",
  },
  {
    slug: "curiosity-chronicles",
    name: "Curiosity Chronicles",
    short: "Curiosity Chronicles",
    tagline: "YouTube channel · @CuriosityChronicles_1",
    model: "YouTube channel",
    url: "https://www.youtube.com/@CuriosityChronicles_1",
    accent: "--p5",
    currency: "ZAR",
    primaryMetric: "subscribers",
    primaryMetricLabel: "Subscribers",
    health: "ok",
    healthNote: "Posting again from 28 Oct 2026 — one kids' Short a day, made by Toni",
    youtubeChannelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ",
  },
  {
    slug: "woefbox",
    name: "Woefbox",
    short: "Woefbox",
    tagline: "Good things for good dogs.",
    model: "DTC pet accessories",
    url: "",
    accent: "--p6",
    currency: "ZAR",
    primaryMetric: "orders",
    primaryMetricLabel: "Orders",
    health: "warn",
    healthNote: "Pre-launch: research and store build in progress",
  },
  {
    slug: "maison-aurelle",
    name: "Maison Aurelle",
    short: "Aurelle",
    tagline: "The art of leaving an impression.",
    model: "DTC fine fragrance",
    url: "https://ateliernoir.co.za",
    accent: "--p7",
    currency: "ZAR",
    primaryMetric: "orders",
    primaryMetricLabel: "Orders",
    health: "warn",
    healthNote: "No payments yet: bag and reservations stay in the browser",
  },
] as const;

export const BUSINESS_BY_SLUG: Record<BusinessSlug, Business> = Object.fromEntries(
  BUSINESSES.map((b) => [b.slug, b]),
) as Record<BusinessSlug, Business>;

/** The live version of businesses/SETUP.md. Green when a key is present. */
export const SOURCES: readonly SourceStatus[] = [
  {
    id: "ga4",
    label: "Google Analytics 4",
    detail: "Visitors, sources, behaviour",
    perBusiness: { expressbnb: "mock", novavida: "mock", dripfontein: "mock", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "gsc",
    label: "Search Console",
    detail: "What people search to find you",
    perBusiness: { expressbnb: "mock", novavida: "mock", dripfontein: "mock", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "cloudflare",
    label: "Cloudflare Analytics",
    detail: "Ad-block-proof visitor count",
    perBusiness: { expressbnb: "mock", novavida: "mock", dripfontein: "mock", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "wordpress",
    label: "WordPress REST",
    detail: "Publish blog + SEO pages",
    perBusiness: { expressbnb: "mock", novavida: "missing", dripfontein: "mock", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "woo",
    label: "WooCommerce",
    detail: "Orders and revenue (read-only)",
    perBusiness: { expressbnb: "mock", novavida: "missing", dripfontein: "mock", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "meta",
    label: "Meta Graph",
    detail: "Instagram + Facebook — needs app review",
    perBusiness: { expressbnb: "mock", novavida: "missing", dripfontein: "mock", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "gbp",
    label: "Google Business Profile",
    detail: "Local SEO + review capture",
    perBusiness: { expressbnb: "mock", novavida: "missing", dripfontein: "mock", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "tiktok",
    label: "TikTok Posting",
    detail: "Own approval track — drafts queue meanwhile",
    perBusiness: { expressbnb: "missing", novavida: "missing", dripfontein: "mock", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "youtube",
    label: "YouTube Data API",
    detail: "Subscribers, views, uploads",
    perBusiness: { expressbnb: "missing", novavida: "missing", dripfontein: "missing", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
  },
  {
    id: "whatsapp",
    label: "WhatsApp Business",
    detail: "Lead capture into CRM",
    perBusiness: { expressbnb: "missing", novavida: "missing", dripfontein: "missing", "curiosity-chronicles": "missing", woefbox: "missing", "maison-aurelle": "missing" },
    cost: "paid per conversation",
  },
] as const;

// ── formatting ────────────────────────────────────────────────

/** Rands, no cents. Never add across currencies — every business here is ZAR. */
export function zar(value: number): string {
  return "R" + value.toLocaleString("en-ZA", { maximumFractionDigits: 0 });
}

export function compact(value: number): string {
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + "M";
  if (value >= 10_000) return Math.round(value / 1000) + "k";
  if (value >= 1000) return (value / 1000).toFixed(1) + "k";
  return value.toLocaleString();
}

export function pct(value: number): string {
  return (value > 0 ? "+" : "") + Math.round(value * 100) + "%";
}

export function timeAgoShort(iso: string): string {
  const mins = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.round(mins / 60)}h`;
  return `${Math.round(mins / 1440)}d`;
}


export const HEALTH_COLOR: Record<Health, string> = {
  ok: "var(--pos)",
  warn: "var(--amber)",
  down: "var(--neg)",
};

export const KIND_META: Record<Approval["kind"], { label: string; badge: string }> = {
  social_post: { label: "Social", badge: "b-purple" },
  blog_post: { label: "Blog", badge: "b-blue" },
  review_reply: { label: "Review", badge: "b-amber" },
  seo_page: { label: "SEO page", badge: "b-teal" },
};

export const MODE_META: Record<SourceMode, { label: string; badge: string }> = {
  live: { label: "live", badge: "b-green" },
  mock: { label: "demo", badge: "b-amber" },
  missing: { label: "not set up", badge: "b-grey" },
};
