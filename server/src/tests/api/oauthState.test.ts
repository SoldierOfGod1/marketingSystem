/**
 * OAuth state signing.
 *
 * The Google callback cannot carry the API key — Google redirects the owner's
 * browser to it, not our code — so `state` is the only thing standing between
 * the callback and anyone on the internet who can reach it. An attacker who
 * could forge state would have their own Google account's refresh token written
 * into the owner's vault, and every "measurement" after that would come from a
 * property they control.
 *
 * These tests are that boundary.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { signState, verifyState, type OAuthState } from "../../api/oauth/state.js";

const SECRET = "b8f3c1d9a7e54216bd0c93af7182e5d640ac9b3e17f825c4a6d0e9317bf42a05";
const OTHER = "0000ffff1111eeee2222dddd3333cccc4444bbbb5555aaaa6666999977778888";

const state = (over: Partial<OAuthState> = {}): OAuthState => ({
  businessId: "biz_alpha",
  ga4PropertyId: "480123456",
  gscSiteUrl: "sc-domain:alpha.co.za",
  ...over,
});

describe("oauth state", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("round-trips what it signed", () => {
    const token = signState(state(), SECRET);
    expect(verifyState(token, SECRET)).toMatchObject({
      businessId: "biz_alpha",
      ga4PropertyId: "480123456",
      gscSiteUrl: "sc-domain:alpha.co.za",
    });
  });

  it("carries only one source when only one was given", () => {
    const token = signState(state({ ga4PropertyId: undefined }), SECRET);
    const back = verifyState(token, SECRET);
    expect(back?.ga4PropertyId).toBeUndefined();
    expect(back?.gscSiteUrl).toBe("sc-domain:alpha.co.za");
  });

  /** The forgery case. A different key must not verify. */
  it("rejects state signed with another secret", () => {
    const token = signState(state(), OTHER);
    expect(verifyState(token, SECRET)).toBeNull();
  });

  it("rejects state with a tampered payload", () => {
    const token = signState(state(), SECRET);
    const [payload, sig] = token.split(".");
    // Re-point the flow at another business, keeping the original signature.
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(payload ?? "", "base64url").toString()), businessId: "biz_beta" }),
    ).toString("base64url");
    expect(verifyState(`${forged}.${sig}`, SECRET)).toBeNull();
  });

  it("rejects a missing or malformed signature", () => {
    const token = signState(state(), SECRET);
    const [payload] = token.split(".");
    expect(verifyState(payload ?? "", SECRET)).toBeNull();
    expect(verifyState(`${payload}.`, SECRET)).toBeNull();
    expect(verifyState(`${payload}.not-a-signature`, SECRET)).toBeNull();
    expect(verifyState("", SECRET)).toBeNull();
    expect(verifyState("....", SECRET)).toBeNull();
  });

  /**
   * A consent screen left open for an hour is an abandoned flow, not a resumed
   * one. Expiry bounds how long a leaked redirect URL stays usable.
   */
  it("rejects state that has expired", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-31T10:00:00Z"));
    const token = signState(state(), SECRET);

    vi.setSystemTime(new Date("2026-08-31T10:09:00Z"));
    expect(verifyState(token, SECRET)).not.toBeNull();

    vi.setSystemTime(new Date("2026-08-31T10:11:00Z"));
    expect(verifyState(token, SECRET)).toBeNull();
  });

  /**
   * Two flows started in the same millisecond must not produce the same token.
   * Without a nonce, state would be a pure function of its inputs and therefore
   * replayable across sessions.
   */
  it("produces a distinct token every time", () => {
    const a = signState(state(), SECRET);
    const b = signState(state(), SECRET);
    expect(a).not.toBe(b);
  });

  it("carries a YouTube channel on its own", () => {
    const token = signState(
      { businessId: "biz_alpha", youtubeChannelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ" },
      SECRET,
    );
    const back = verifyState(token, SECRET);
    expect(back).toEqual({ businessId: "biz_alpha", youtubeChannelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ" });
  });

  it("refuses to sign a state with no source at all", () => {
    expect(() => signState(state({ ga4PropertyId: undefined, gscSiteUrl: undefined }), SECRET)).toThrow(
      /at least one/i,
    );
  });
});
