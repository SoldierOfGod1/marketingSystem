/**
 * The scheduler — what actually sends a scheduled post.
 *
 * This is the part that runs with nobody watching, so it has to be honest about
 * the two ways it could hurt a live Page: publishing before its time, and
 * publishing the same post twice because two ticks overlapped.
 */
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import { publishDue } from "../../core/publishing.js";
import { approvals } from "../../data/repos/approvals.js";
import { businesses } from "../../data/repos/businesses.js";
import { envPrefixFor } from "../../providers/social/metaPages.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";

const SLUG = "sched-co";
const MINUTE = 60_000;
let businessId: string;

const future = (ms: number) => new Date(Date.now() + ms).toISOString();
const past = (ms: number) => new Date(Date.now() - ms).toISOString();

beforeEach(async () => {
  await resetTestDb();
  businessId = (await businesses.create({ name: "Sched Co", slug: SLUG })).id;
  vi.stubEnv(`${envPrefixFor(SLUG)}_META_PAGE_ID`, "777");
  vi.stubEnv(`${envPrefixFor(SLUG)}_META_ACCESS_TOKEN`, "tok");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await closePool();
});

function stubFetch() {
  let n = 0;
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: `777_${++n}` }), { status: 200 }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

async function scheduledPost(when: string, title = "Ballito") {
  const item = await approvals.add(businessId, {
    kind: "social_post",
    channel: "meta",
    payload: { title, message: `${title} in November` },
  });
  await approvals.decide(businessId, item.id, "approved", "owner", when);
  return item;
}

describe("publishDue", () => {
  it("publishes a post whose time has arrived", async () => {
    const fetchMock = stubFetch();
    const item = await scheduledPost(past(MINUTE));

    const sent = await publishDue();

    expect(sent).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const after = await approvals.get(businessId, item.id);
    expect(after?.status).toBe("published");
    expect(after?.externalRef).toBe("777_1");
  });

  it("leaves a post scheduled for later alone", async () => {
    const fetchMock = stubFetch();
    const item = await scheduledPost(future(30 * MINUTE));

    expect(await publishDue()).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await approvals.get(businessId, item.id))?.status).toBe("approved");
  });

  it("does not publish the same post twice when two ticks overlap", async () => {
    const fetchMock = stubFetch();
    const item = await scheduledPost(past(MINUTE));

    await Promise.all([publishDue(), publishDue()]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await approvals.get(businessId, item.id))?.status).toBe("published");
  });

  it("keeps going when one post fails, and records why", async () => {
    let call = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      call += 1;
      return call === 1
        ? new Response(JSON.stringify({ error: { message: "nope" } }), { status: 500 })
        : new Response(JSON.stringify({ id: "777_ok" }), { status: 200 });
    }));
    const first = await scheduledPost(past(10 * MINUTE), "Breaks");
    const second = await scheduledPost(past(MINUTE), "Works");

    await publishDue();

    expect((await approvals.get(businessId, first.id))?.status).toBe("failed");
    expect((await approvals.get(businessId, first.id))?.failureReason).toMatch(/HTTP 500/);
    expect((await approvals.get(businessId, second.id))?.status).toBe("published");
  });
});
