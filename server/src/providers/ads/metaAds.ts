/**
 * Meta Ads Manager — Ads layer.
 * Real: Marketing API v21 campaign create. Mock: deterministic campaign id.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface CreateCampaignInput {
  name: string;
  objective: string;
  dailyBudget: number;
}

export class MetaAdsProvider extends BaseProvider {
  constructor() {
    super({ key: "metaAds", name: "Meta Ads Manager", layer: "ads" });
  }

  get configured(): boolean {
    return Boolean(config.metaAccessToken && config.metaAdAccountId);
  }
  protected get missingDetail(): string {
    return "Set META_ACCESS_TOKEN and META_AD_ACCOUNT_ID to launch live campaigns.";
  }

  async createCampaign(input: CreateCampaignInput) {
    return this.call<{ campaignId: string; name: string; status: string }>(
      "createCampaign",
      async () => {
        const url = `https://graph.facebook.com/v21.0/act_${config.metaAdAccountId}/campaigns`;
        // Real params: name, objective, status=PAUSED, special_ad_categories, access_token.
        const body = new URLSearchParams({
          name: input.name,
          objective: input.objective,
          status: "PAUSED",
          special_ad_categories: "[]",
          access_token: config.metaAccessToken!,
        });
        const res = await this.http<{ id: string }>(url, { method: "POST", body });
        return { data: { campaignId: res.id, name: input.name, status: "paused" }, externalId: res.id };
      },
      () => {
        const id = mockId("camp");
        return { data: { campaignId: id, name: input.name, status: "paused" }, externalId: id };
      },
    );
  }

  async stats() {
    return this.call<{ spend: number; impressions: number; clicks: number; cpc: number; roas: number }>(
      "stats",
      async () => {
        const url = `https://graph.facebook.com/v21.0/act_${config.metaAdAccountId}/insights?fields=spend,impressions,clicks,cpc&access_token=${config.metaAccessToken}`;
        const res = await this.http<{ data?: Array<Record<string, string>> }>(url);
        const row = res.data?.[0] ?? {};
        return {
          data: {
            spend: Number(row.spend ?? 0),
            impressions: Number(row.impressions ?? 0),
            clicks: Number(row.clicks ?? 0),
            cpc: Number(row.cpc ?? 0),
            roas: 0,
          },
        };
      },
      () => ({ data: { spend: 1240.5, impressions: 210000, clicks: 3400, cpc: 0.36, roas: 4.2 } }),
    );
  }
}
