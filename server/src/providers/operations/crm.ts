/**
 * CRM — Operations layer.
 * Internal, DB-backed (not an external vendor), so it is ALWAYS live: `configured`
 * returns true and the mock branch is never taken. It is the write path that keeps
 * contacts + interactions in the CRM Database that feeds Analytics + Owner Reports.
 *
 * Every method takes businessId first, matching the db facade — an internal
 * provider is exactly where an unscoped write would be easiest to overlook.
 */
import { BaseProvider } from "../base.js";
import { db } from "../../data/db.js";
import type { Contact } from "../../types.js";

export interface UpsertContactInput {
  id?: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  stage?: Contact["stage"];
  source?: string;
  tags?: string[];
}

export class CrmProvider extends BaseProvider {
  constructor() {
    super({ key: "crm", name: "CRM", layer: "operations" });
  }

  // Internal store — no external credentials, always operational.
  get configured(): boolean {
    return true;
  }
  protected get missingDetail(): string {
    return "Internal CRM store — always live.";
  }

  async upsertContact(businessId: string, input: UpsertContactInput) {
    return this.call<Contact>(
      "upsertContact",
      async () => {
        const contact = await db.upsertContact(businessId, {
          id: input.id,
          name: input.name,
          email: input.email ?? null,
          phone: input.phone ?? null,
          stage: input.stage ?? "lead",
          source: input.source ?? "manual",
          tags: input.tags ?? [],
        });
        await db.logEvent(businessId, "crm.contact.upsert", { id: contact.id, stage: contact.stage });
        return { data: contact, externalId: contact.id };
      },
      // Unreachable (configured is always true) but required by the contract.
      () => ({
        data: {
          id: "mock",
          name: input.name,
          email: input.email ?? null,
          phone: input.phone ?? null,
          stage: input.stage ?? "lead",
          source: input.source ?? "manual",
          tags: input.tags ?? [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        } satisfies Contact,
      }),
    );
  }

  async listContacts(businessId: string) {
    return this.call<Contact[]>(
      "listContacts",
      async () => ({ data: await db.listContacts(businessId) }),
      () => ({ data: [] }),
    );
  }

  async logInteraction(businessId: string, contactId: string, channel: string, note: string) {
    return this.call<{ contactId: string; channel: string }>(
      "logInteraction",
      async () => {
        await db.logEvent(businessId, "crm.interaction", { contactId, channel, note });
        return { data: { contactId, channel } };
      },
      () => ({ data: { contactId, channel } }),
    );
  }
}
