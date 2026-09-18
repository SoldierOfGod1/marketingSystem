/**
 * Facebook Page resolution, per business.
 *
 * Each business posts to its own Page with its own Page token. The failure this
 * guards against is the quiet one: a NovaVida post landing on the ExpressBNB
 * Page because both resolved to one shared META_PAGE_ID.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { metaPageFor, envPrefixFor, anyMetaPageConfigured } from "../../providers/social/metaPages.js";
import { MetaProvider } from "../../providers/social/meta.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("envPrefixFor", () => {
  it("upper-cases a slug and turns separators into underscores", () => {
    expect(envPrefixFor("expressbnb")).toBe("EXPRESSBNB");
    expect(envPrefixFor("orch-co")).toBe("ORCH_CO");
  });
});

describe("metaPageFor", () => {
  it("reads the business's own Page id and token", () => {
    vi.stubEnv("NOVAVIDA_META_PAGE_ID", "111");
    vi.stubEnv("NOVAVIDA_META_ACCESS_TOKEN", "tok-nova");
    expect(metaPageFor("novavida")).toEqual({ pageId: "111", accessToken: "tok-nova" });
  });

  it("returns null when either half is missing or blank", () => {
    vi.stubEnv("NOVAVIDA_META_PAGE_ID", "111");
    vi.stubEnv("NOVAVIDA_META_ACCESS_TOKEN", "  ");
    expect(metaPageFor("novavida")).toBeNull();

    vi.stubEnv("EXPRESSBNB_META_PAGE_ID", "");
    vi.stubEnv("EXPRESSBNB_META_ACCESS_TOKEN", "tok-x");
    expect(metaPageFor("expressbnb")).toBeNull();
  });

  it("never borrows another business's Page", () => {
    vi.stubEnv("EXPRESSBNB_META_PAGE_ID", "222");
    vi.stubEnv("EXPRESSBNB_META_ACCESS_TOKEN", "tok-x");
    expect(metaPageFor("novavida")).toBeNull();
  });

  it("reports whether any business has a Page connected", () => {
    expect(anyMetaPageConfigured()).toBe(false);
    vi.stubEnv("DRIPFONTEIN_META_PAGE_ID", "333");
    vi.stubEnv("DRIPFONTEIN_META_ACCESS_TOKEN", "tok-d");
    expect(anyMetaPageConfigured()).toBe(true);
  });
});

describe("MetaProvider.publish", () => {
  function stubFetch() {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "page_post_1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("posts to the given Page's feed with that Page's token", async () => {
    const fetchMock = stubFetch();
    const r = await new MetaProvider().publish({ message: "hello" }, { pageId: "111", accessToken: "tok-nova" });

    expect(r.ok).toBe(true);
    expect(r.mode).toBe("live");
    expect(r.externalId).toBe("page_post_1");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v21.0/111/feed");
    const body = init.body as URLSearchParams;
    expect(body.get("access_token")).toBe("tok-nova");
    expect(body.get("message")).toBe("hello");
  });

  it("stays in mock mode and makes no request when the business has no Page", async () => {
    const fetchMock = stubFetch();
    const r = await new MetaProvider().publish({ message: "hello" }, null);

    expect(r.mode).toBe("mock");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
