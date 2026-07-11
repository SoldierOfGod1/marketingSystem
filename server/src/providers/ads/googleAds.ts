/**
 * Google Ads — Ads layer.
 * Real: Google Ads API v18 campaign mutate. Mock: deterministic resource name.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface CreateCampaignInput {
  name: string;
  objective: string;
  dailyBudget: number;
}

export class GoogleAdsProvider extends BaseProvider {
  constructor() {
    super({ key: "googleAds", name: "Google Ads", layer: "ads" });
  }

  get configured(): boolean {
    return Boolean(config.googleAdsDeveloperToken && config.googleAdsCustomerId);
  }
  protected get missingDetail(): string {
    return "Set GOOGLE_ADS_DEVELOPER_TOKEN and GOOGLE_ADS_CUSTOMER_ID to launch live campaigns.";
  }

  async createCampaign(input: CreateCampaignInput) {
    return this.call<{ campaignResourceName: string; name: string; status: string }>(
      "createCampaign",
      async () => {
        const url = `https://googleads.googleapis.com/v18/customers/${config.googleAdsCustomerId}/campaigns:mutate`;
        // Needs developer-token + OAuth Bearer headers; body carries campaign operations.
        const res = await this.http<{ results?: Array<{ resourceName: string }> }>(url, {
          method: "POST",
          headers: {
            "developer-token": config.googleAdsDeveloperToken!,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ operations: [{ create: { name: input.name, status: "PAUSED" } }] }),
        });
        const rn = res.results?.[0]?.resourceName ?? "";
        return { data: { campaignResourceName: rn, name: input.name, status: "paused" }, externalId: rn };
      },
      () => {
        const rn = `customers/${config.googleAdsCustomerId ?? "0"}/campaigns/${mockId("g")}`;
        return { data: { campaignResourceName: rn, name: input.name, status: "paused" }, externalId: rn };
      },
    );
  }

  async stats() {
    return this.call<{ cost: number; impressions: number; clicks: number; cpc: number; conversions: number }>(
      "stats",
      async () => {
        const url = `https://googleads.googleapis.com/v18/customers/${config.googleAdsCustomerId}/googleAds:searchStream`;
        // Same developer-token + OAuth headers; GAQL query returns metrics rows.
        const res = await this.http<{ results?: Array<{ metrics?: Record<string, number> }> }>(url, {
          method: "POST",
          headers: {
            "developer-token": config.googleAdsDeveloperToken!,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ query: "SELECT metrics.cost_micros FROM campaign" }),
        });
        const m = res.results?.[0]?.metrics ?? {};
        return {
          data: {
            cost: Number(m.cost_micros ?? 0) / 1_000_000,
            impressions: Number(m.impressions ?? 0),
            clicks: Number(m.clicks ?? 0),
            cpc: 0,
            conversions: Number(m.conversions ?? 0),
          },
        };
      },
      () => ({ data: { cost: 980.2, impressions: 145000, clicks: 2900, cpc: 0.34, conversions: 88 } }),
    );
  }
}
