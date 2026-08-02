/** Ad campaigns, scoped to a business. */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { isoRequired } from "../rows.js";
import type { Campaign } from "../../types.js";

interface CampaignRow {
  id: string;
  name: string;
  platform: Campaign["platform"];
  objective: string;
  /** NUMERIC arrives from node-postgres as a string, to avoid float rounding. */
  daily_budget: string;
  status: Campaign["status"];
  created_at: Date;
}

function toCampaign(row: CampaignRow): Campaign {
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    objective: row.objective,
    dailyBudget: Number(row.daily_budget),
    status: row.status,
    createdAt: isoRequired(row.created_at),
  };
}

const COLUMNS = "id, name, platform, objective, daily_budget, status, created_at";

export type CampaignInput = Omit<Campaign, "id" | "createdAt">;

export const campaigns = {
  async list(businessId: string): Promise<Campaign[]> {
    const rows = await query<CampaignRow>(
      `SELECT ${COLUMNS} FROM campaigns
        WHERE business_id = $1
        ORDER BY created_at DESC, id DESC`,
      [businessId],
    );
    return rows.map(toCampaign);
  },

  async add(businessId: string, input: CampaignInput): Promise<Campaign> {
    const row = await queryOne<CampaignRow>(
      `INSERT INTO campaigns (id, business_id, name, platform, objective, daily_budget, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING ${COLUMNS}`,
      [nanoid(), businessId, input.name, input.platform, input.objective, input.dailyBudget, input.status],
    );
    if (!row) throw new Error("campaign insert returned no row");
    return toCampaign(row);
  },
};
