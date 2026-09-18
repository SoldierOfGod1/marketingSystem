/**
 * Retrying a failed publish.
 *
 * The dangerous case is the one that produced this: Facebook answered HTTP 500
 * after 32 seconds, and a 500 does not say whether the post was created. A
 * blind retry can therefore post twice to a live Page. So a retry first asks
 * the Page whether this exact text is already there.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from "vitest";
import { retryApproval } from "../../core/publishing.js";
import { db } from "../../data/db.js";
import { businesses } from "../../data/repos/businesses.js";
import { approvals } from "../../data/repos/approvals.js";
import { envPrefixFor } from "../../providers/social/metaPages.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";

const SLUG = "retry-co";
const MESSAGE = "Thinking about Zanzibar? Timing matters.";
let businessId: string;

beforeAll(async () => {
  await resetTestDb();
});

beforeEach(async () => {
  await resetTestDb();
  businessId = (await businesses.create({ name: "Retry Co", slug: SLUG })).id;
  vi.stubEnv(`${envPrefixFor(SLUG)}_META_PAGE_ID`, "111");
  vi.stubEnv(`${envPrefixFor(SLUG)}_META_ACCESS_TOKEN`, "tok");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await closePool();
});

/** An approval that has already failed a publish, as the real one did. */
async function failedPost() {
  const item = await approvals.add(businessId, {
    kind: "social_post",
    channel: "meta",
    payload: { title: "Zanzibar", message: MESSAGE },
  });
  await approvals.decide(businessId, item.id, "approved", "owner");
  await approvals.markFailed(businessId, item.id, "Meta Business (Pages) request failed (HTTP 500)");
  return item;
}

function stubFetch(handler: (url: string) => object) {
  const fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(handler(url)), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("retryApproval", () => {
  it("publishes again when the Page does not already have the post", async () => {
    const fetchMock = stubFetch((url) =>
      url.includes("/feed?") ? { data: [{ id: "111_1", message: "something else" }] } : { id: "111_new" },
    );

    const after = await retryApproval(businessId, (await failedPost()).id);

    expect(after?.status).toBe("published");
    expect(after?.externalRef).toBe("111_new");
    expect(after?.failureReason).toBeNull();
  });

  it("does not post twice when the failed attempt actually went through", async () => {
    const fetchMock = stubFetch((url) =>
      url.includes("/feed?") ? { data: [{ id: "111_already", message: MESSAGE }] } : { id: "111_DUPLICATE" },
    );

    const after = await retryApproval(businessId, (await failedPost()).id);

    expect(after?.status).toBe("published");
    expect(after?.externalRef).toBe("111_already");
    // One call only: the lookup. Nothing was posted.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("leaves anything that has not failed alone", async () => {
    const fetchMock = stubFetch(() => ({ id: "nope" }));
    const item = await approvals.add(businessId, {
      kind: "social_post",
      channel: "meta",
      payload: { message: MESSAGE },
    });

    const after = await retryApproval(businessId, item.id);

    expect(after?.status).toBe("pending");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns null for an approval that is not this business's", async () => {
    expect(await retryApproval(businessId, "no-such-id")).toBeNull();
  });

  it("records the new reason when the retry fails too", async () => {
    stubFetch((url) => {
      if (url.includes("/feed?")) return { data: [] };
      throw new Error("unreachable");
    });
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).includes("/feed?")) return new Response(JSON.stringify({ data: [] }), { status: 200 });
      return new Response(JSON.stringify({ error: { message: "still broken" } }), { status: 500 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const after = await retryApproval(businessId, (await failedPost()).id);

    expect(after?.status).toBe("failed");
    expect(after?.failureReason).toMatch(/HTTP 500/);
  });
});
