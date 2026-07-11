/**
 * CRM Database — persistent store for the marketing system.
 *
 * Default: lowdb (a JSON file, zero native deps, boots on any OS).
 * Production: set DATABASE_URL and implement a Postgres-backed Db with the same
 * shape; callers depend only on the exported `db` object, not on lowdb.
 */
import { Low } from "lowdb";
import { JSONFilePreset } from "lowdb/node";
import { nanoid } from "nanoid";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger } from "../logger.js";
import type { Campaign, Contact, ContentDraft, Review } from "../types.js";

const log = createLogger("data:db");

export interface Schema {
  contacts: Contact[];
  reviews: Review[];
  drafts: ContentDraft[];
  campaigns: Campaign[];
  events: Array<{ id: string; type: string; at: string; data: Record<string, unknown> }>;
}

const DEFAULT: Schema = {
  contacts: [],
  reviews: [],
  drafts: [],
  campaigns: [],
  events: [],
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, "..", "..", "data.json");

let instance: Low<Schema> | null = null;

async function get(): Promise<Low<Schema>> {
  if (!instance) {
    instance = await JSONFilePreset<Schema>(DB_PATH, DEFAULT);
    log.info("crm database ready", { path: DB_PATH });
  }
  return instance;
}

function stamp(): string {
  return new Date().toISOString();
}

export const db = {
  async seedIfEmpty(seed: Partial<Schema>): Promise<void> {
    const d = await get();
    if (d.data.contacts.length === 0 && seed.contacts) d.data.contacts.push(...seed.contacts);
    if (d.data.reviews.length === 0 && seed.reviews) d.data.reviews.push(...seed.reviews);
    if (d.data.campaigns.length === 0 && seed.campaigns) d.data.campaigns.push(...seed.campaigns);
    await d.write();
  },

  // ── Contacts ────────────────────────────────────────────────
  async listContacts(): Promise<Contact[]> {
    return (await get()).data.contacts;
  },
  async upsertContact(input: Omit<Contact, "id" | "createdAt" | "updatedAt"> & { id?: string }): Promise<Contact> {
    const d = await get();
    const now = stamp();
    if (input.id) {
      const existing = d.data.contacts.find((c) => c.id === input.id);
      if (existing) {
        Object.assign(existing, input, { updatedAt: now });
        await d.write();
        return existing;
      }
    }
    const contact: Contact = {
      id: input.id ?? nanoid(),
      name: input.name,
      email: input.email ?? null,
      phone: input.phone ?? null,
      stage: input.stage,
      source: input.source,
      tags: input.tags ?? [],
      createdAt: now,
      updatedAt: now,
    };
    d.data.contacts.push(contact);
    await d.write();
    return contact;
  },

  // ── Reviews ─────────────────────────────────────────────────
  async listReviews(): Promise<Review[]> {
    return (await get()).data.reviews;
  },
  async addReview(review: Omit<Review, "id" | "createdAt">): Promise<Review> {
    const d = await get();
    const r: Review = { ...review, id: nanoid(), createdAt: stamp() };
    d.data.reviews.push(r);
    await d.write();
    return r;
  },
  async markReviewResponded(id: string): Promise<void> {
    const d = await get();
    const r = d.data.reviews.find((x) => x.id === id);
    if (r) {
      r.respondedAt = stamp();
      await d.write();
    }
  },

  // ── Content drafts ──────────────────────────────────────────
  async listDrafts(): Promise<ContentDraft[]> {
    return (await get()).data.drafts;
  },
  async addDraft(draft: Omit<ContentDraft, "id" | "createdAt">): Promise<ContentDraft> {
    const d = await get();
    const item: ContentDraft = { ...draft, id: nanoid(), createdAt: stamp() };
    d.data.drafts.push(item);
    await d.write();
    return item;
  },

  // ── Campaigns ───────────────────────────────────────────────
  async listCampaigns(): Promise<Campaign[]> {
    return (await get()).data.campaigns;
  },
  async addCampaign(c: Omit<Campaign, "id" | "createdAt">): Promise<Campaign> {
    const d = await get();
    const item: Campaign = { ...c, id: nanoid(), createdAt: stamp() };
    d.data.campaigns.push(item);
    await d.write();
    return item;
  },

  // ── Events (activity feed / analytics source) ───────────────
  async logEvent(type: string, data: Record<string, unknown>): Promise<void> {
    const d = await get();
    d.data.events.push({ id: nanoid(), type, at: stamp(), data });
    await d.write();
  },
  async listEvents(limit = 100): Promise<Schema["events"]> {
    const d = await get();
    return d.data.events.slice(-limit).reverse();
  },
};

export function dbBackend(): "lowdb" | "postgres" {
  return process.env.DATABASE_URL ? "postgres" : "lowdb";
}
