/** Activity events, scoped to a business. Feeds analytics and the dashboard. */
import { nanoid } from "nanoid";
import { query } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { EventRecord } from "../../types.js";

interface EventRow {
  id: string;
  type: string;
  data: Record<string, unknown>;
  at: Date;
}

function toEvent(row: EventRow): EventRecord {
  return {
    id: row.id,
    type: row.type,
    data: row.data,
    at: isoRequired(row.at),
  };
}

export const events = {
  async log(businessId: string, type: string, data: Record<string, unknown>): Promise<void> {
    await query(
      `INSERT INTO events (id, business_id, type, data)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [nanoid(), businessId, type, JSON.stringify(data)],
    );
  },

  async list(businessId: string, limit = 100): Promise<EventRecord[]> {
    const rows = await query<EventRow>(
      `SELECT id, type, data, at FROM events
        WHERE business_id = $1
        ORDER BY at DESC, id DESC
        LIMIT $2`,
      [businessId, limit],
    );
    return rows.map(toEvent);
  },
};
