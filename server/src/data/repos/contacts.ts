/** Contacts, scoped to a business. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { Contact } from "../../types.js";

interface ContactRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  stage: Contact["stage"];
  source: string;
  tags: string[];
  created_at: Date;
  updated_at: Date;
}

function toContact(row: ContactRow): Contact {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    stage: row.stage,
    source: row.source,
    tags: row.tags,
    createdAt: isoRequired(row.created_at),
    updatedAt: isoRequired(row.updated_at),
  };
}

const COLUMNS = "id, name, email, phone, stage, source, tags, created_at, updated_at";

export type ContactInput = Omit<Contact, "id" | "createdAt" | "updatedAt"> & { id?: string };

export const contacts = {
  async list(businessId: string): Promise<Contact[]> {
    const rows = await query<ContactRow>(
      `SELECT ${COLUMNS} FROM contacts
        WHERE business_id = $1
        ORDER BY created_at DESC, id DESC`,
      [businessId],
    );
    return rows.map(toContact);
  },

  /**
   * Insert, or update when `id` is supplied.
   *
   * business_id appears in the conflict branch's WHERE as well as the INSERT,
   * so a caller cannot update another tenant's row by guessing its id — the
   * update matches nothing, RETURNING yields no row, and this throws.
   */
  async upsert(businessId: string, input: ContactInput): Promise<Contact> {
    const row = await queryOne<ContactRow>(
      `INSERT INTO contacts (id, business_id, name, email, phone, stage, source, tags)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (id) DO UPDATE SET
         name       = EXCLUDED.name,
         email      = EXCLUDED.email,
         phone      = EXCLUDED.phone,
         stage      = EXCLUDED.stage,
         source     = EXCLUDED.source,
         tags       = EXCLUDED.tags,
         updated_at = now()
       WHERE contacts.business_id = $2
       RETURNING ${COLUMNS}`,
      [
        input.id ?? nanoid(),
        businessId,
        input.name,
        input.email ?? null,
        input.phone ?? null,
        input.stage,
        input.source,
        input.tags ?? [],
      ],
    );
    if (!row) throw new Error("contact upsert affected no row (wrong business?)");
    return toContact(row);
  },
};
