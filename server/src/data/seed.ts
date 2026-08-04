/**
 * Seed the tenant table from the business workspaces on disk.
 *
 * `businesses/{slug}/business.json` is the source of truth for which businesses
 * exist — the same file the brand kit and setup checklist live beside. Seeding
 * reads it rather than hardcoding a list, so adding a fourth business means
 * adding a folder, not editing this file.
 *
 * Idempotent: a business is created only when its slug is absent, and demo CRM
 * rows are inserted only when that business has none.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";
import { createLogger } from "../logger.js";
import { db } from "./db.js";
import type { Business } from "../types.js";

const log = createLogger("data:seed");

const WORKSPACES_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..", "..", "..", "businesses",
);

/** The subset of business.json this layer cares about. */
interface WorkspaceConfig {
  slug: string;
  name: string;
  timezone?: string;
}

function isWorkspaceConfig(value: unknown): value is WorkspaceConfig {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.slug === "string" && v.slug.length > 0 && typeof v.name === "string";
}

/**
 * Read every businesses/{slug}/business.json.
 *
 * A malformed or unreadable file is logged and skipped rather than aborting
 * boot — one broken workspace should not take the other two offline.
 */
async function readWorkspaces(): Promise<WorkspaceConfig[]> {
  let entries: string[];
  try {
    entries = await fs.readdir(WORKSPACES_DIR);
  } catch (err) {
    log.warn("no businesses/ directory found; nothing to seed", {
      dir: WORKSPACES_DIR,
      error: err instanceof Error ? err.message : "unknown",
    });
    return [];
  }

  const configs: WorkspaceConfig[] = [];
  for (const entry of entries) {
    const file = path.join(WORKSPACES_DIR, entry, "business.json");
    try {
      const parsed: unknown = JSON.parse(await fs.readFile(file, "utf8"));
      if (!isWorkspaceConfig(parsed)) {
        log.warn("business.json missing slug or name; skipped", { file });
        continue;
      }
      configs.push(parsed);
    } catch (err) {
      // ENOENT is expected for non-workspace entries like SETUP.md.
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") {
        log.warn("could not read business.json; skipped", {
          file,
          error: err instanceof Error ? err.message : "unknown",
        });
      }
    }
  }
  return configs.sort((a, b) => a.slug.localeCompare(b.slug));
}

/** Demo CRM rows so a fresh dashboard is not blank. Never inserted twice. */
async function seedDemoRows(business: Business): Promise<void> {
  if ((await db.listContacts(business.id)).length > 0) return;

  await db.upsertContact(business.id, {
    name: "Demo Contact",
    email: "demo@example.com",
    phone: null,
    stage: "lead",
    source: "seed",
    tags: ["demo"],
  });
  await db.logEvent(business.id, "seed.created", { slug: business.slug });
}

/**
 * Registers every workspace as a business. Returns them, with the configured
 * default first so callers that need "the" business get a predictable one.
 */
export async function seed(): Promise<Business[]> {
  const workspaces = await readWorkspaces();
  const registered: Business[] = [];

  for (const workspace of workspaces) {
    const existing = await db.businesses.getBySlug(workspace.slug);
    const business =
      existing ??
      (await db.businesses.create({
        name: workspace.name,
        slug: workspace.slug,
        timezone: workspace.timezone ?? "UTC",
      }));

    if (!existing) log.info("business registered", { slug: business.slug, id: business.id });
    if (config.seedDemoData) await seedDemoRows(business);

    registered.push(business);
  }

  if (registered.length === 0) {
    log.warn("no businesses registered — the dashboard will be empty");
  }

  // Default first; the rest keep their slug order.
  return registered.sort((a, b) => {
    if (a.slug === config.defaultBusinessSlug) return -1;
    if (b.slug === config.defaultBusinessSlug) return 1;
    return 0;
  });
}
