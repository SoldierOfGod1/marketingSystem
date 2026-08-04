/**
 * CRM Database — Postgres-backed, multi-tenant.
 *
 * A thin façade over the per-entity repositories in ./repos. It exists so
 * callers keep depending on one `db` object rather than six imports.
 *
 * Every method takes `businessId` first, with no default. That is the whole
 * point: an unscoped read is a compile error, not a silent cross-tenant leak.
 */
import { businesses } from "./repos/businesses.js";
import { contacts, type ContactInput } from "./repos/contacts.js";
import { reviews, type ReviewInput } from "./repos/reviews.js";
import { drafts, type DraftInput } from "./repos/drafts.js";
import { campaigns, type CampaignInput } from "./repos/campaigns.js";
import { events } from "./repos/events.js";
import type { Campaign, Contact, ContentDraft, EventRecord, Review } from "../types.js";

export const db = {
  /** Tenant root. Not business-scoped, for obvious reasons. */
  businesses,

  // ── Contacts ────────────────────────────────────────────────
  listContacts(businessId: string): Promise<Contact[]> {
    return contacts.list(businessId);
  },
  upsertContact(businessId: string, input: ContactInput): Promise<Contact> {
    return contacts.upsert(businessId, input);
  },

  // ── Reviews ─────────────────────────────────────────────────
  listReviews(businessId: string): Promise<Review[]> {
    return reviews.list(businessId);
  },
  addReview(businessId: string, input: ReviewInput): Promise<Review> {
    return reviews.add(businessId, input);
  },
  markReviewResponded(businessId: string, id: string): Promise<void> {
    return reviews.markResponded(businessId, id);
  },

  // ── Content drafts ──────────────────────────────────────────
  listDrafts(businessId: string): Promise<ContentDraft[]> {
    return drafts.list(businessId);
  },
  addDraft(businessId: string, input: DraftInput): Promise<ContentDraft> {
    return drafts.add(businessId, input);
  },

  // ── Campaigns ───────────────────────────────────────────────
  listCampaigns(businessId: string): Promise<Campaign[]> {
    return campaigns.list(businessId);
  },
  addCampaign(businessId: string, input: CampaignInput): Promise<Campaign> {
    return campaigns.add(businessId, input);
  },

  // ── Events (activity feed / analytics source) ───────────────
  logEvent(businessId: string, type: string, data: Record<string, unknown>): Promise<void> {
    return events.log(businessId, type, data);
  },
  listEvents(businessId: string, limit = 100): Promise<EventRecord[]> {
    return events.list(businessId, limit);
  },
};

export function dbBackend(): "postgres" {
  return "postgres";
}
