/** Content drafts, scoped to a business. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { Channel, ContentDraft } from "../../types.js";

interface DraftRow {
  id: string;
  title: string;
  body: string;
  channel: Channel;
  tags: string[];
  source: ContentDraft["source"];
  created_at: Date;
}

function toDraft(row: DraftRow): ContentDraft {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    channel: row.channel,
    tags: row.tags,
    source: row.source,
    createdAt: isoRequired(row.created_at),
  };
}

const COLUMNS = "id, title, body, channel, tags, source, created_at";

export type DraftInput = Omit<ContentDraft, "id" | "createdAt">;

export const drafts = {
  async list(businessId: string): Promise<ContentDraft[]> {
    const rows = await query<DraftRow>(
      `SELECT ${COLUMNS} FROM drafts
        WHERE business_id = $1
        ORDER BY created_at DESC, id DESC`,
      [businessId],
    );
    return rows.map(toDraft);
  },

  async add(businessId: string, input: DraftInput): Promise<ContentDraft> {
    const row = await queryOne<DraftRow>(
      `INSERT INTO drafts (id, business_id, title, body, channel, tags, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [nanoid(), businessId, input.title, input.body, input.channel, input.tags ?? [], input.source],
    );
    if (!row) throw new Error("draft insert returned no row");
    return toDraft(row);
  },
};
