/**
 * Credential request validation.
 *
 * The vault will happily encrypt and store any string, which is why the shape
 * check has to happen here. A Google connection missing half of itself would
 * otherwise be stored, listed as connected, and measure nothing — the failure
 * that looks identical to working right up until you check the numbers.
 */
import { describe, it, expect } from "vitest";
import { CredentialSchema } from "../../api/schemas.js";

const REFRESH = "1//0gRefreshToken";

const parse = (provider: string, secret: string) =>
  CredentialSchema.safeParse({ provider, secret });

describe("credential validation", () => {
  it("accepts a complete GA4 connection", () => {
    const res = parse("ga4", JSON.stringify({ propertyId: "480123456", refreshToken: REFRESH }));
    expect(res.success).toBe(true);
  });

  it("accepts a complete Search Console connection", () => {
    const res = parse("searchConsole", JSON.stringify({ siteUrl: "sc-domain:x.co.za", refreshToken: REFRESH }));
    expect(res.success).toBe(true);
  });

  it("refuses a GA4 connection with no property id", () => {
    const res = parse("ga4", JSON.stringify({ refreshToken: REFRESH }));
    expect(res.success).toBe(false);
    if (!res.success) expect(JSON.stringify(res.error.issues)).toMatch(/propertyId/);
  });

  it("refuses a bare token pasted into the Google box", () => {
    const res = parse("ga4", REFRESH);
    expect(res.success).toBe(false);
  });

  /**
   * The error must name the missing field and nothing else. This message is
   * returned to the dashboard, so a parser that echoed the input would put a
   * refresh token in an HTTP response body.
   */
  it("says what is missing without repeating the secret", () => {
    const res = parse("ga4", JSON.stringify({ propertyId: "480123456", refreshToken: "" }));
    expect(res.success).toBe(false);
    if (!res.success) {
      const text = JSON.stringify(res.error.issues);
      expect(text).toMatch(/refreshToken/);
      expect(text).not.toContain("480123456");
    }
  });

  /**
   * Every other provider still takes a bare token. The structured rule applies
   * only where a connection genuinely has two halves.
   */
  it("leaves single-secret providers alone", () => {
    expect(parse("instagram", "EAAG-a-page-access-token").success).toBe(true);
    expect(parse("wordpress", "abcd efgh ijkl mnop").success).toBe(true);
  });

  it("still rejects an empty secret for any provider", () => {
    expect(parse("instagram", "").success).toBe(false);
  });

  it("rejects a provider that is not on the list", () => {
    expect(parse("instgram", "typo-token").success).toBe(false);
  });
});
