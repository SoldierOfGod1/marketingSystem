/**
 * Business (tenant) repository.
 *
 * The root entity — everything else is scoped to a row in this table, so this
 * is the only repository whose methods do NOT take a businessId.
 */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { Business, NewBusiness } from "../../types.js";

interface BusinessRow {
  id: string;
  slug: string;
  name: string;
  timezone: string;
  status: "active" | "paused";
  created_at: Date;
  updated_at: Date;
}

function toBusiness(row: BusinessRow): Business {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    timezone: row.timezone,
    status: row.status,
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
  };
}

const COLUMNS = "id, slug, name, timezone, status, created_at, updated_at";

export const businesses = {
  async list(): Promise<Business[]> {
    const rows = await query<BusinessRow>(
      `SELECT ${COLUMNS} FROM businesses ORDER BY created_at DESC, id DESC`,
    );
    return rows.map(toBusiness);
  },

  async get(id: string): Promise<Business | null> {
    const row = await queryOne<BusinessRow>(`SELECT ${COLUMNS} FROM businesses WHERE id = $1`, [id]);
    return row ? toBusiness(row) : null;
  },

  async getBySlug(slug: string): Promise<Business | null> {
    const row = await queryOne<BusinessRow>(`SELECT ${COLUMNS} FROM businesses WHERE slug = $1`, [slug]);
    return row ? toBusiness(row) : null;
  },

  async create(input: NewBusiness): Promise<Business> {
    const row = await queryOne<BusinessRow>(
      `INSERT INTO businesses (id, slug, name, timezone, status)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING ${COLUMNS}`,
      [nanoid(), input.slug, input.name, input.timezone ?? "UTC", input.status ?? "active"],
    );
    if (!row) throw new Error("business insert returned no row");
    return toBusiness(row);
  },
};
