/**
 * Business id → the Facebook Page that business posts to.
 *
 * The Page lives under the business's slug in .env, so this is the one place
 * that turns a tenant id into a slug for that purpose. An unknown business
 * resolves to no Page, which keeps the Meta provider in mock mode.
 */
import { db } from "../data/db.js";
import { metaPageFor, type MetaPage } from "../providers/social/metaPages.js";

export async function metaPageForBusiness(businessId: string): Promise<MetaPage | null> {
  const business = await db.businesses.get(businessId);
  return business ? metaPageFor(business.slug) : null;
}
