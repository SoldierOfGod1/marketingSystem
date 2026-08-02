/** Reviews, scoped to a business. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { iso, isoRequired } from "../rows.js";
import type { Review } from "../../types.js";

interface ReviewRow {
  id: string;
  author: string;
  rating: number;
  text: string;
  platform: Review["platform"];
  responded_at: Date | null;
  created_at: Date;
}

function toReview(row: ReviewRow): Review {
  return {
    id: row.id,
    author: row.author,
    rating: row.rating,
    text: row.text,
    platform: row.platform,
    respondedAt: iso(row.responded_at),
    createdAt: isoRequired(row.created_at),
  };
}

const COLUMNS = "id, author, rating, text, platform, responded_at, created_at";

export type ReviewInput = Omit<Review, "id" | "createdAt">;

export const reviews = {
  async list(businessId: string): Promise<Review[]> {
    const rows = await query<ReviewRow>(
      `SELECT ${COLUMNS} FROM reviews
        WHERE business_id = $1
        ORDER BY created_at DESC, id DESC`,
      [businessId],
    );
    return rows.map(toReview);
  },

  async add(businessId: string, input: ReviewInput): Promise<Review> {
    const row = await queryOne<ReviewRow>(
      `INSERT INTO reviews (id, business_id, author, rating, text, platform, responded_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [nanoid(), businessId, input.author, input.rating, input.text, input.platform, input.respondedAt],
    );
    if (!row) throw new Error("review insert returned no row");
    return toReview(row);
  },

  /** Scoped by business_id, so one business cannot close another's review. */
  async markResponded(businessId: string, id: string): Promise<void> {
    await query("UPDATE reviews SET responded_at = now() WHERE id = $1 AND business_id = $2", [
      id,
      businessId,
    ]);
  },
};
