/**
 * Request validation for the action endpoint.
 *
 * Each task type declares the exact payload its orchestrator handler reads, so
 * an unauthenticated-shaped or malformed body is rejected at the edge rather
 * than dead-lettering deep in the queue. The union is discriminated on `type`,
 * which means adding a TaskType without a schema is a compile error.
 */
import { z } from "zod";
import type { TaskType } from "../types.js";

const CHANNELS = ["meta", "instagram", "tiktok", "youtube", "buffer", "wordpress", "sms", "email"] as const;

/** Channels that `publish-social` can actually dispatch to. */
const SOCIAL_CHANNELS = ["meta", "instagram", "tiktok", "youtube", "buffer"] as const;

const empty = z.object({}).strict();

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
      message: z.string().min(1).max(5_000),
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

  webhook: z
    .object({
      source: z.string().min(1).max(100),
      body: z.record(z.unknown()).default({}),
    })
    .strict(),
} as const satisfies Record<TaskType, z.ZodTypeAny>;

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
