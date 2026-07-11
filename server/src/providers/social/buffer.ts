/**
 * Buffer / Later — Social Media layer.
 * Real: Buffer updates/create (Bearer token). Mock: deterministic update id.
 */
import { BaseProvider, mockId } from "../base.js";
import { config } from "../../config.js";

export interface ScheduleInput {
  text: string;
  profileIds: string[];
  scheduledAt: string; // ISO 8601
}

export class BufferProvider extends BaseProvider {
  constructor() {
    super({ key: "buffer", name: "Buffer / Later", layer: "social" });
  }

  get configured(): boolean {
    return Boolean(config.bufferAccessToken);
  }
  protected get missingDetail(): string {
    return "Set BUFFER_ACCESS_TOKEN to schedule live.";
  }

  async schedule(input: ScheduleInput) {
    return this.call<{ updateId: string; scheduledAt: string; text: string }>(
      "schedule",
      async () => {
        const url = "https://api.bufferapp.com/1/updates/create.json";
        const body = new URLSearchParams({ text: input.text, scheduled_at: input.scheduledAt });
        for (const id of input.profileIds) body.append("profile_ids[]", id);
        const res = await this.http<{ updates: { id: string }[] }>(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${config.bufferAccessToken}` },
          body,
        });
        const id = res.updates[0]?.id ?? "";
        return {
          data: { updateId: id, scheduledAt: input.scheduledAt, text: input.text },
          externalId: id,
        };
      },
      () => {
        const id = mockId("buf");
        return {
          data: { updateId: id, scheduledAt: input.scheduledAt, text: input.text },
          externalId: id,
        };
      },
    );
  }

  async pendingCount() {
    return this.call<{ pending: number }>(
      "pendingCount",
      async () => {
        const url = "https://api.bufferapp.com/1/profiles.json";
        const res = await this.http<{ counts?: { pending?: number } }[]>(url, {
          headers: { Authorization: `Bearer ${config.bufferAccessToken}` },
        });
        const pending = res.reduce((sum, p) => sum + (p.counts?.pending ?? 0), 0);
        return { data: { pending } };
      },
      () => ({ data: { pending: 12 } }),
    );
  }
}
