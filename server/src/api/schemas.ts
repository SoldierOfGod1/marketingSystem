/**
 * Request validation for the action endpoint.
 *
 * Each task type declares the exact payload its orchestrator handler reads, so
 * an unauthenticated-shaped or malformed body is rejected at the edge rather
 * than dead-lettering deep in the queue. The union is discriminated on `type`,
 * which means adding a TaskType without a schema is a compile error.
 */
import { z } from "zod";
import { parseGa4Secret, parseGscSecret } from "../providers/analytics/connection.js";
import { MEDIA_FILE_NAME, mediaTypeOf } from "../core/media.js";
import type { TaskType } from "../types.js";

const CHANNELS = ["meta", "instagram", "tiktok", "youtube", "buffer", "wordpress", "sms", "email"] as const;

/** Channels that `publish-social` can actually dispatch to. */
const SOCIAL_CHANNELS = ["meta", "instagram", "tiktok", "youtube", "buffer"] as const;

const empty = z.object({}).strict();

/** A file in the business's media folder; its extension must match its type. */
const postMedia = z
  .object({
    type: z.enum(["image", "video"]),
    file: z.string().regex(MEDIA_FILE_NAME, "must be a bare file name"),
    alt: z.string().max(300).optional(),
  })
  .strict()
  .refine((m) => mediaTypeOf(m.file) === m.type, { message: "file extension does not match type" });

/** E.164 — the format Twilio requires. */
const phone = z.string().regex(/^\+[1-9]\d{6,14}$/, "must be E.164, e.g. +27821234567");

/**
 * `z.string().url()` also accepts `javascript:`, `data:` and `file:`. These
 * values are handed to vendors that fetch them server-side, so restrict the
 * scheme rather than relying on the vendor to do it.
 */
const httpUrl = z
  .string()
  .url()
  .refine((u) => /^https?:\/\//i.test(u), { message: "must be an http(s) URL" });

export const PayloadSchemas = {
  "publish-social": z
    .object({
      channel: z.enum(SOCIAL_CHANNELS),
      title: z.string().max(200).optional(),
      message: z.string().min(1).max(5_000),
      /** Notes for the reviewer (what to attach, what to check). Never published. */
      notes: z.string().max(2_000).optional(),
      media: z.array(postMedia).max(10).optional(),
      link: httpUrl.optional(),
      imageUrl: httpUrl.optional(),
      videoUrl: httpUrl.optional(),
    })
    .strict()
    // Instagram publishes an image and TikTok a video; without the asset the
    // vendor call is guaranteed to fail, so reject it here instead.
    .refine((p) => p.channel !== "instagram" || Boolean(p.imageUrl), {
      message: "instagram requires imageUrl",
      path: ["imageUrl"],
    })
    // Facebook takes either photos or one video per post, never both.
    .refine((p) => {
      const videos = (p.media ?? []).filter((m) => m.type === "video").length;
      return videos === 0 || (videos === 1 && p.media!.length === 1);
    }, { message: "a post carries either images or a single video", path: ["media"] })
    .refine((p) => p.channel !== "tiktok" || Boolean(p.videoUrl), {
      message: "tiktok requires videoUrl",
      path: ["videoUrl"],
    }),

  "generate-content": z
    .object({
      topic: z.string().min(1).max(500),
      channel: z.enum(CHANNELS).default("wordpress"),
      audience: z.string().max(200).optional(),
      tone: z.string().max(100).optional(),
    })
    .strict(),

  "sync-reviews": empty,

  "respond-review": z
    .object({
      reviewId: z.string().min(1).max(200),
      text: z.string().min(1).max(2_000),
    })
    .strict(),

  "send-sms": z
    .object({
      to: phone,
      body: z.string().min(1).max(1_600),
    })
    .strict(),

  "send-email": z
    .object({
      to: z.string().email(),
      subject: z.string().min(1).max(300),
      html: z.string().min(1).max(100_000),
    })
    .strict(),

  "launch-ad": z
    .object({
      name: z.string().min(1).max(200),
      objective: z.string().min(1).max(100),
      dailyBudget: z.number().positive().max(1_000_000),
      platform: z.enum(["meta-ads", "google-ads"]),
    })
    .strict(),

  "generate-report": empty,

  /**
   * `days` is how far back to ask each source for.
   *
   * Capped at 365 because both Google APIs slow sharply over longer windows and
   * an accidental 10-year backfill would burn the daily quota in one request.
   */
  "ingest-metrics": z
    .object({
      days: z.number().int().positive().max(365).default(28),
    })
    .strict(),

  webhook: z
    .object({
      source: z.string().min(1).max(100),
      body: z.record(z.string(), z.unknown()).default({}),
    })
    .strict(),
} as const satisfies Record<TaskType, z.ZodType>;

/**
 * A request is `{ type, payload, delayMs? }` where `payload` must match the
 * schema for that `type`.
 */
export const ActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("publish-social"), payload: PayloadSchemas["publish-social"], delayMs: delay() }),
  z.object({ type: z.literal("generate-content"), payload: PayloadSchemas["generate-content"], delayMs: delay() }),
  z.object({ type: z.literal("sync-reviews"), payload: PayloadSchemas["sync-reviews"].default({}), delayMs: delay() }),
  z.object({ type: z.literal("respond-review"), payload: PayloadSchemas["respond-review"], delayMs: delay() }),
  z.object({ type: z.literal("send-sms"), payload: PayloadSchemas["send-sms"], delayMs: delay() }),
  z.object({ type: z.literal("send-email"), payload: PayloadSchemas["send-email"], delayMs: delay() }),
  z.object({ type: z.literal("launch-ad"), payload: PayloadSchemas["launch-ad"], delayMs: delay() }),
  z.object({ type: z.literal("generate-report"), payload: PayloadSchemas["generate-report"].default({}), delayMs: delay() }),
  z.object({ type: z.literal("webhook"), payload: PayloadSchemas["webhook"], delayMs: delay() }),
]);

function delay() {
  return z.number().int().min(0).max(86_400_000).optional();
}

export type ActionRequest = z.infer<typeof ActionSchema>;

// ─────────────────────────────────────────────────────────────
// Approvals
// ─────────────────────────────────────────────────────────────

/**
 * The queue read.
 *
 * An unparseable or out-of-range value is a 400 rather than a silent fallback
 * to the default: `?status=pendign` returning the whole queue reads as "nothing
 * is pending", which is the opposite of the truth.
 */
export const ApprovalQuerySchema = z
  .object({
    status: z.enum(["pending", "approved", "rejected", "published", "failed"]).optional(),
    // Coerced because query strings are always strings; capped because an
    // uncapped limit is a way to ask one request to serialise the whole table.
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
    // `business` is consumed by resolveBusiness upstream; allowed through here
    // so a scoped request is not rejected as an unknown parameter.
    business: z.string().optional(),
  })
  .strict();

/**
 * The owner's tap.
 *
 * Only the two decisions a human can make. `published` and `failed` are real
 * statuses but not decisions — reaching them requires an actual publish
 * attempt, so they are not offered here.
 *
 * `.strict()` is doing real work: it rejects a body carrying `businessId`
 * outright rather than ignoring it, so a caller attempting to name a tenant
 * gets a 400 instead of a 200 that silently did something else.
 */
export const DecisionSchema = z
  .object({
    decision: z.enum(["approved", "rejected"]),
    /**
     * When an approved post should go out. Omitted means now, on this tap.
     *
     * Must be in the future: a past time would publish on the next tick, which
     * is not what anyone picking a date means. Capped at 90 days so a mistyped
     * year does not park a post in the queue until 2125.
     */
    scheduledFor: z
      .string()
      .datetime({ offset: true })
      .refine((v) => {
        const at = Date.parse(v);
        return at > Date.now() + 30_000 && at < Date.now() + 90 * 86_400_000;
      }, { message: "must be between a minute from now and 90 days away" })
      .optional(),
  })
  .strict()
  .refine((d) => d.decision === "approved" || !d.scheduledFor, {
    message: "only an approved post can be scheduled",
    path: ["scheduledFor"],
  });

// ─────────────────────────────────────────────────────────────
// Credentials
// ─────────────────────────────────────────────────────────────

/**
 * Providers a credential may be stored for.
 *
 * A closed list rather than a free string: an open one lets a typo create a
 * credential under "instgram" that is stored, encrypted, listed as connected,
 * and never read by anything.
 */
export const CREDENTIAL_PROVIDERS = [
  "meta", "instagram", "tiktok", "youtube",
  "wordpress", "googleBusinessProfile", "googleMaps",
  "metaAds", "googleAds", "woocommerce", "ga4", "searchConsole",
  "cloudflare", "twilio", "sendgrid", "whatsapp",
] as const;

export const CredentialSchema = z
  .object({
    provider: z.enum(CREDENTIAL_PROVIDERS),
    /**
     * Capped generously — an OAuth refresh token can be long — but capped, and
     * required to be non-empty. An empty secret would store cleanly and then
     * present as a configured provider that fails at the vendor.
     */
    secret: z.string().min(1).max(8_000),
  })
  .strict()
  /**
   * The two Google providers carry a structured connection, not a bare token —
   * a refresh token plus the property it grants access to. Validated with the
   * same parser the ingest loop reads it back with, so a connection that would
   * be unusable is refused here rather than stored, encrypted, and listed as
   * connected while returning nothing forever.
   */
  .superRefine((value, ctx) => {
    const parse =
      value.provider === "ga4" ? parseGa4Secret
      : value.provider === "searchConsole" ? parseGscSecret
      : null;
    if (!parse) return;

    try {
      parse(value.secret);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        path: ["secret"],
        // The parser's messages name the missing field and never echo the
        // secret, so they are safe to return to the dashboard.
        message: err instanceof Error ? err.message : "connection is not valid",
      });
    }
  });

/**
 * Starting a Google connection.
 *
 * At least one source must be named. A flow connecting nothing still costs the
 * owner a consent screen and still mints a refresh token, so it is refused
 * here rather than producing a credential that measures nothing.
 *
 * Neither value is secret — a GA4 property id is printed on a settings page —
 * but both are bounded and shape-checked, because they end up inside a signed
 * state parameter and then in a URL.
 */
export const GoogleConnectSchema = z
  .object({
    /** Bare numeric property id, e.g. "480123456". */
    ga4PropertyId: z
      .string()
      .trim()
      .regex(/^\d{6,20}$/, "GA4 property id is the bare number from Admin -> Property details")
      .optional(),
    /** As Search Console lists it: "sc-domain:example.co.za" or an https prefix. */
    gscSiteUrl: z
      .string()
      .trim()
      .max(300)
      .refine((v) => v.startsWith("sc-domain:") || /^https?:\/\//i.test(v), {
        message: 'Site URL must look like "sc-domain:example.co.za" or start with https://',
      })
      .optional(),
    /** The channel id, "UC" plus 22 characters — not the @handle. */
    youtubeChannelId: z
      .string()
      .trim()
      .regex(/^UC[A-Za-z0-9_-]{22}$/, "YouTube channel id starts with UC and is 24 characters (YouTube Studio -> Settings -> Channel -> Advanced)")
      .optional(),
  })
  .strict()
  .refine((v) => Boolean(v.ga4PropertyId ?? v.gscSiteUrl ?? v.youtubeChannelId), {
    message: "Give a GA4 property id, a Search Console site URL, or a YouTube channel id",
  });
