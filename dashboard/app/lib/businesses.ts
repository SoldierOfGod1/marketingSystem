/**
 * The three businesses this platform runs, plus the demo dataset the portfolio
 * view renders until real GA4 / Search Console / Meta / WooCommerce credentials
 * land. Every field here has a real counterpart in `businesses/{slug}/business.json`.
 *
 * Shapes deliberately mirror what the live API will return, so swapping the demo
 * source for `api.portfolio()` is a one-line change in the page, not a rewrite.
 */

export type BusinessSlug = "expressbnb" | "novavida" | "dripfontein";
export type Health = "ok" | "warn" | "down";
export type SourceMode = "live" | "mock" | "missing";

/** What a business is measured on. A booking is not a lead is not an order. */
export type PrimaryMetric = "bookings" | "leads" | "orders";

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
}

export interface BusinessMetrics {
  slug: BusinessSlug;
  visitors: number;
  visitorsDelta: number;
  /** Cloudflare's count. Higher than GA4 by the ad-block rate. */
  visitorsUnblocked: number;
  primary: number;
  primaryDelta: number;
  revenue: number;
  revenueDelta: number;
  published: number;
  pendingApproval: number;
  searchImpressions: number;
  /** 14-day visitor series, oldest first. */
  series: number[];
}

export interface Approval {
  id: string;
  business: BusinessSlug;
  kind: "social_post" | "blog_post" | "review_reply" | "seo_page";
  channel: string;
  title: string;
  excerpt: string;
  createdAt: string;
  /** Set on review replies so low-star fires surface first. */
  rating?: number;
  urgent?: boolean;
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
    tagline: "Digital transformation, AI, cyber, POPIA",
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
    healthNote: "Ad-block gap 31% — trust the Cloudflare count here",
  },
] as const;

export const BUSINESS_BY_SLUG: Record<BusinessSlug, Business> = Object.fromEntries(
  BUSINESSES.map((b) => [b.slug, b]),
) as Record<BusinessSlug, Business>;

/** Demo metrics. Replaced wholesale by the API once Block 1 of SETUP.md is done. */
export const DEMO_METRICS: readonly BusinessMetrics[] = [
  {
    slug: "expressbnb",
    visitors: 8120,
    visitorsDelta: 0.12,
    visitorsUnblocked: 9010,
    primary: 46,
    primaryDelta: 0.09,
    revenue: 218400,
    revenueDelta: 0.14,
    published: 18,
    pendingApproval: 3,
    searchImpressions: 41200,
    series: [520, 545, 610, 588, 640, 702, 668, 590, 615, 690, 745, 710, 688, 720],
  },
  {
    slug: "novavida",
    visitors: 950,
    visitorsDelta: -0.03,
    visitorsUnblocked: 1010,
    primary: 7,
    primaryDelta: 0.4,
    revenue: 0,
    revenueDelta: 0,
    published: 6,
    pendingApproval: 2,
    searchImpressions: 890,
    series: [82, 76, 71, 74, 68, 70, 65, 72, 69, 63, 66, 61, 64, 62],
  },
  {
    slug: "dripfontein",
    visitors: 3410,
    visitorsDelta: 0.34,
    visitorsUnblocked: 4470,
    primary: 165,
    primaryDelta: 0.28,
    revenue: 52300,
    revenueDelta: 0.31,
    published: 17,
    pendingApproval: 2,
    searchImpressions: 12800,
    series: [180, 195, 210, 188, 240, 265, 258, 232, 271, 290, 310, 288, 302, 331],
  },
] as const;

export const METRICS_BY_SLUG: Record<BusinessSlug, BusinessMetrics> = Object.fromEntries(
  DEMO_METRICS.map((m) => [m.slug, m]),
) as Record<BusinessSlug, BusinessMetrics>;

const minutesAgo = (n: number): string => new Date(Date.now() - n * 60_000).toISOString();

export const DEMO_APPROVALS: readonly Approval[] = [
  {
    id: "a1",
    business: "dripfontein",
    kind: "review_reply",
    channel: "Google",
    title: "2★ review from Thabo M.",
    excerpt: "Order arrived late and the hoodie sizing runs small. Draft apologises, offers exchange, no excuses.",
    createdAt: minutesAgo(22),
    rating: 2,
    urgent: true,
  },
  {
    id: "a2",
    business: "expressbnb",
    kind: "social_post",
    channel: "Instagram",
    title: "Ballito before the schools break up",
    excerpt: "November is the window — warm sea, no queues, rates still low. Three places we'd book this week.",
    createdAt: minutesAgo(48),
  },
  {
    id: "a3",
    business: "novavida",
    kind: "blog_post",
    channel: "Website",
    title: "POPIA gives you 30 days. Most businesses can't do it in 30 weeks.",
    excerpt: "What a data subject access request actually requires, and the three systems that make it impossible.",
    createdAt: minutesAgo(95),
  },
  {
    id: "a4",
    business: "dripfontein",
    kind: "social_post",
    channel: "Instagram",
    title: "Melanin Drip restock — Friday, 40 units",
    excerpt: "Restocked. Won't last.",
    createdAt: minutesAgo(140),
  },
  {
    id: "a5",
    business: "expressbnb",
    kind: "seo_page",
    channel: "Website",
    title: "Self-catering in Ballito — 12 places, sorted by walk to beach",
    excerpt: "Batch 1 of 25. Passed quality gate: real availability, real distances, 640 unique words.",
    createdAt: minutesAgo(180),
  },
  {
    id: "a6",
    business: "novavida",
    kind: "social_post",
    channel: "LinkedIn",
    title: "The cheapest cybersecurity control is still MFA",
    excerpt: "It stops most of what actually happens to SA small businesses. It costs nothing. Almost nobody switches it on.",
    createdAt: minutesAgo(240),
  },
  {
    id: "a7",
    business: "expressbnb",
    kind: "review_reply",
    channel: "Google",
    title: "5★ review from Nadia K.",
    excerpt: "Thanks her by name, references the Drakensberg stay, invites her back for the winter rates.",
    createdAt: minutesAgo(310),
    rating: 5,
  },
] as const;

/** The live version of businesses/SETUP.md. Green when a key is present. */
export const SOURCES: readonly SourceStatus[] = [
  {
    id: "ga4",
    label: "Google Analytics 4",
    detail: "Visitors, sources, behaviour",
    perBusiness: { expressbnb: "mock", novavida: "mock", dripfontein: "mock" },
  },
  {
    id: "gsc",
    label: "Search Console",
    detail: "What people search to find you",
    perBusiness: { expressbnb: "mock", novavida: "mock", dripfontein: "mock" },
  },
  {
    id: "cloudflare",
    label: "Cloudflare Analytics",
    detail: "Ad-block-proof visitor count",
    perBusiness: { expressbnb: "mock", novavida: "mock", dripfontein: "mock" },
  },
  {
    id: "wordpress",
    label: "WordPress REST",
    detail: "Publish blog + SEO pages",
    perBusiness: { expressbnb: "mock", novavida: "missing", dripfontein: "mock" },
  },
  {
    id: "woo",
    label: "WooCommerce",
    detail: "Orders and revenue (read-only)",
    perBusiness: { expressbnb: "mock", novavida: "missing", dripfontein: "mock" },
  },
  {
    id: "meta",
    label: "Meta Graph",
    detail: "Instagram + Facebook — needs app review",
    perBusiness: { expressbnb: "mock", novavida: "missing", dripfontein: "mock" },
  },
  {
    id: "gbp",
    label: "Google Business Profile",
    detail: "Local SEO + review capture",
    perBusiness: { expressbnb: "mock", novavida: "missing", dripfontein: "mock" },
  },
  {
    id: "tiktok",
    label: "TikTok Posting",
    detail: "Own approval track — drafts queue meanwhile",
    perBusiness: { expressbnb: "missing", novavida: "missing", dripfontein: "mock" },
  },
  {
    id: "whatsapp",
    label: "WhatsApp Business",
    detail: "Lead capture into CRM",
    perBusiness: { expressbnb: "missing", novavida: "missing", dripfontein: "missing" },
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

/** Ad-block gap: how much of your real audience GA4 never sees. */
export function blockRate(m: BusinessMetrics): number {
  if (m.visitorsUnblocked <= 0) return 0;
  return (m.visitorsUnblocked - m.visitors) / m.visitorsUnblocked;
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
