/**
 * Seed data so the dashboard shows a realistic picture on first boot.
 * Idempotent: only fills empty collections.
 */
import { db } from "./db.js";
import type { Campaign, Contact, Review } from "../types.js";

const now = new Date();
const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

const contacts: Contact[] = [
  { id: "c1", name: "Amara Okafor", email: "amara@example.com", phone: "+14165550101", stage: "customer", source: "google", tags: ["repeat"], createdAt: daysAgo(40), updatedAt: daysAgo(3) },
  { id: "c2", name: "Liam Chen", email: "liam@example.com", phone: "+14165550102", stage: "prospect", source: "instagram", tags: [], createdAt: daysAgo(20), updatedAt: daysAgo(2) },
  { id: "c3", name: "Sofia Rossi", email: "sofia@example.com", phone: null, stage: "lead", source: "meta-ads", tags: ["hot"], createdAt: daysAgo(5), updatedAt: daysAgo(1) },
  { id: "c4", name: "Noah Patel", email: null, phone: "+14165550104", stage: "customer", source: "referral", tags: [], createdAt: daysAgo(60), updatedAt: daysAgo(10) },
  { id: "c5", name: "Emma Dubois", email: "emma@example.com", phone: "+14165550105", stage: "lead", source: "tiktok", tags: [], createdAt: daysAgo(2), updatedAt: daysAgo(2) },
  { id: "c6", name: "Kofi Mensah", email: "kofi@example.com", phone: "+14165550106", stage: "churned", source: "google", tags: ["winback"], createdAt: daysAgo(120), updatedAt: daysAgo(30) },
];

const reviews: Review[] = [
  { id: "r1", author: "Amara O.", rating: 5, text: "Fantastic local service, highly recommend!", platform: "google", respondedAt: daysAgo(3), createdAt: daysAgo(4) },
  { id: "r2", author: "Liam C.", rating: 4, text: "Great work, quick turnaround.", platform: "google", respondedAt: null, createdAt: daysAgo(2) },
  { id: "r3", author: "Sofia R.", rating: 5, text: "Best in Toronto. The team really cares.", platform: "meta", respondedAt: null, createdAt: daysAgo(1) },
];

const campaigns: Campaign[] = [
  { id: "cam1", name: "Summer Local Awareness", platform: "meta-ads", objective: "REACH", dailyBudget: 40, status: "active", createdAt: daysAgo(14) },
  { id: "cam2", name: "Search — Web Design Toronto", platform: "google-ads", objective: "LEADS", dailyBudget: 55, status: "active", createdAt: daysAgo(10) },
];

export async function seed(): Promise<void> {
  await db.seedIfEmpty({ contacts, reviews, campaigns });
}
