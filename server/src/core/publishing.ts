/**
 * Publishing — the only road from an approved draft to a live channel.
 *
 * A post is published from its approval row, never from a request body, so what
 * goes out is exactly the text the owner reviewed. Only an `approved`
 * social_post is published; anything else is left alone.
 *
 * A publish is attempted once. The row moves to `published` (with the vendor
 * post id) or to `failed` (with a reason the owner can read). There is no
 * automatic retry: a retried post that actually went through the first time is
 * a duplicate on a live Page. The owner requeues a failure deliberately.
 *
 * A provider in mock mode has posted nothing, so it is recorded as a failure.
 * Reporting a mock as "published" would tell the owner a post is live when it
 * is not.
 */
import { createLogger } from "../logger.js";
import { db } from "../data/db.js";
import { providers } from "../providers/index.js";
import { metaPageForBusiness } from "./socialPages.js";
import { resolveMediaFile } from "./media.js";
import type { PostMediaFile } from "../providers/social/meta.js";
import type { Approval, Channel, TransitionResult } from "../types.js";

const log = createLogger("core:publishing");

/** A picture or video attached to a post, named by file in businesses/<slug>/media/. */
export interface PostMediaRef {
  type: "image" | "video";
  file: string;
  alt?: string;
}

/** The fields a social_post approval carries in its payload. */
export interface SocialPostPayload {
  title?: string;
  message: string;
  link?: string;
  imageUrl?: string;
  videoUrl?: string;
  notes?: string;
  media?: PostMediaRef[];
}

/** Pick the social provider for a channel; defaults to Meta. */
function socialFor(channel: Channel) {
  switch (channel) {
    case "instagram":
      return providers.instagram;
    case "tiktok":
      return providers.tiktok;
    case "youtube":
      return providers.youtube;
    case "buffer":
      return providers.buffer;
    default:
      return providers.meta;
  }
}

const NOT_CONNECTED: Record<string, string> = {
  meta: "Facebook Page not connected for this business — nothing was posted.",
};

function messageOf(approval: Approval): string | null {
  const message = approval.payload.message;
  return typeof message === "string" && message.trim() ? message : null;
}

/**
 * The approval's media as files on disk. Returns an error string instead when
 * any file is missing, so a post never goes out without the picture the owner
 * approved it with.
 */
async function mediaFilesOf(businessId: string, approval: Approval): Promise<PostMediaFile[] | string> {
  const raw = approval.payload.media;
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const business = await db.businesses.get(businessId);
  if (!business) return "Business not found.";

  const files: PostMediaFile[] = [];
  for (const entry of raw as Array<Partial<PostMediaRef>>) {
    const file = typeof entry?.file === "string" ? entry.file : "";
    const full = resolveMediaFile(business.slug, file);
    if (!full || (entry.type !== "image" && entry.type !== "video")) {
      return `Attached media is missing: ${file || "(unnamed)"}`;
    }
    files.push({ type: entry.type, path: full });
  }
  return files;
}

const optionalString = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value : undefined;

/**
 * Publish one approved social post. Returns the updated row, or null when the
 * approval does not exist for this business.
 */
export async function publishApproval(businessId: string, approvalId: string): Promise<Approval | null> {
  const approval = await db.getApproval(businessId, approvalId);
  if (!approval) return null;
  if (approval.kind !== "social_post" || approval.status !== "approved") {
    log.warn("publish skipped: not an approved social post", {
      businessId, approvalId, kind: approval.kind, status: approval.status,
    });
    return approval;
  }

  const message = messageOf(approval);
  if (!message) return settle(await db.markApprovalFailed(businessId, approvalId, "Post has no text."), approval);

  const channel = approval.channel as Channel;
  const provider = socialFor(channel);
  const page = provider === providers.meta ? await metaPageForBusiness(businessId) : undefined;
  const link = optionalString(approval.payload.link);
  const imageUrl = optionalString(approval.payload.imageUrl);
  const videoUrl = optionalString(approval.payload.videoUrl);
  const media = await mediaFilesOf(businessId, approval);
  if (typeof media === "string") return settle(await db.markApprovalFailed(businessId, approvalId, media), approval);

  const r = await (provider as { publish: Function }).publish(
    { message, caption: message, text: message, link, imageUrl, videoUrl, media },
    page,
  ) as { ok: boolean; mode: string; error: string | null; externalId?: string };

  await db.logEvent(businessId, "social.publish", {
    approvalId, channel, ok: r.ok, mode: r.mode, externalId: r.externalId,
  });

  if (r.ok && r.mode === "live" && r.externalId) {
    log.info("post published", { businessId, approvalId, channel, externalId: r.externalId });
    return settle(await db.markApprovalPublished(businessId, approvalId, r.externalId), approval);
  }

  const reason = r.mode === "mock"
    ? NOT_CONNECTED[channel] ?? `${channel} is not connected for this business — nothing was posted.`
    : r.error ?? "The platform rejected the post.";
  log.error("post not published", { businessId, approvalId, channel, mode: r.mode });
  return settle(await db.markApprovalFailed(businessId, approvalId, reason), approval);
}

/**
 * Retry a publish that failed, without risking a duplicate.
 *
 * The Page is asked first whether this exact text is already posted: a failed
 * request can still have created the post (an HTTP 500 after a long upload says
 * nothing either way). If it is there, the row is simply corrected to
 * published. Only when the Page clearly does not have it is it sent again.
 */
export async function retryApproval(businessId: string, approvalId: string): Promise<Approval | null> {
  const approval = await db.getApproval(businessId, approvalId);
  if (!approval) return null;
  if (approval.status !== "failed" || approval.kind !== "social_post") return approval;

  const message = messageOf(approval);
  const page = approval.channel === "meta" ? await metaPageForBusiness(businessId) : null;
  if (message && page) {
    try {
      const existing = await providers.meta.findPostByMessage(page, message);
      if (existing) {
        log.warn("retry found the post already on the Page — recording it instead of posting again", {
          businessId, approvalId, externalId: existing,
        });
        // published is only reachable from approved, so clear the failure first.
        await db.requeueApproval(businessId, approvalId);
        return settle(await db.markApprovalPublished(businessId, approvalId, existing), approval);
      }
    } catch (err) {
      // Cannot tell whether it is there, so do not post again.
      const detail = err instanceof Error ? err.message : String(err);
      log.error("retry could not check the Page for a duplicate", { businessId, approvalId, error: detail });
      return settle(
        await db.markApprovalFailed(businessId, approvalId, "Could not check Facebook for a duplicate — not retried."),
        approval,
      );
    }
  }

  const requeued = await db.requeueApproval(businessId, approvalId);
  if (!requeued?.changed) return requeued?.approval ?? approval;
  return publishApproval(businessId, approvalId);
}

/**
 * Publish everything whose scheduled time has arrived.
 *
 * Claims the due rows first, so two overlapping ticks cannot both send the same
 * post. One failure does not stop the rest: each is recorded on its own row,
 * with the reason, for the owner to see and retry.
 */
export async function publishDue(limit = 20): Promise<number> {
  const claimed = await db.claimDueApprovals(limit);
  let sent = 0;
  for (const { businessId, id } of claimed) {
    try {
      const approval = await publishApproval(businessId, id);
      if (approval?.status === "published") sent += 1;
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      log.error("scheduled publish threw", { businessId, approvalId: id, error: detail });
      await db.markApprovalFailed(businessId, id, "The scheduled publish could not be completed.");
    }
  }
  if (claimed.length > 0) log.info("scheduled publishes attempted", { claimed: claimed.length, sent });
  return sent;
}

function settle(result: TransitionResult | null, fallback: Approval): Approval {
  return result?.approval ?? fallback;
}

export class MediaNotFoundError extends Error {
  constructor(readonly file: string) {
    super(`media file not found: ${file}`);
    this.name = "MediaNotFoundError";
  }
}

/** A post submitted for review. Lands as `pending`; publishes only when approved. */
export async function submitSocialPost(
  businessId: string,
  channel: Channel,
  payload: SocialPostPayload,
): Promise<Approval> {
  if (payload.media?.length) {
    const business = await db.businesses.get(businessId);
    const missing = payload.media.find((m) => !business || !resolveMediaFile(business.slug, m.file));
    if (missing) throw new MediaNotFoundError(missing.file);
  }
  const excerpt = payload.message.replace(/\s+/g, " ").trim().slice(0, 180);
  const title = payload.title?.trim() || excerpt.slice(0, 60);
  return db.addApproval(businessId, {
    kind: "social_post",
    channel,
    payload: { ...payload, title, excerpt },
  });
}
