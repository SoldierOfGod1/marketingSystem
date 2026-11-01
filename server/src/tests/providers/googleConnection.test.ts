/**
 * Google connection resolution.
 *
 * The credential vault stores one opaque string per (business, provider). For
 * Google that string carries two things — a refresh token and the property it
 * grants access to — so the parsing between the vault and the adapters is the
 * seam where a bad connection either fails loudly or turns into a live-looking
 * provider that returns nothing. These tests pin it to the former.
 */
import { describe, it, expect, beforeEach, afterAll } from "vitest";
import {
  parseGa4Secret,
  parseGscSecret,
  parseYoutubeSecret,
  ga4ContextFor,
  gscContextFor,
  youtubeContextFor,
  serialiseGa4Secret,
  serialiseGscSecret,
  serialiseYoutubeSecret,
} from "../../providers/analytics/connection.js";
import { credentials } from "../../data/repos/credentials.js";
import { businesses } from "../../data/repos/businesses.js";
import { resetTestDb } from "../helpers/testDb.js";
import { closePool } from "../../data/pg.js";
import type { Business } from "../../types.js";

const REFRESH = "1//0gRefreshTokenForExpressBnb";

describe("parsing a stored Google secret", () => {
  it("reads a well-formed GA4 connection", () => {
    const ctx = parseGa4Secret(JSON.stringify({ propertyId: "480123456", refreshToken: REFRESH }));
    expect(ctx).toEqual({ propertyId: "480123456", refreshToken: REFRESH });
  });

  it("reads a well-formed Search Console connection", () => {
    const ctx = parseGscSecret(
      JSON.stringify({ siteUrl: "sc-domain:expressbnb.co.za", refreshToken: REFRESH }),
    );
    expect(ctx).toEqual({ siteUrl: "sc-domain:expressbnb.co.za", refreshToken: REFRESH });
  });

  /**
   * The half-filled cases are the ones worth guarding. A connection missing its
   * property id decrypts perfectly and looks connected in every list, then
   * returns no data forever — the failure this whole module exists to prevent.
   */
  it("rejects a GA4 connection with no property id", () => {
    expect(() => parseGa4Secret(JSON.stringify({ refreshToken: REFRESH }))).toThrow(/propertyId/);
  });

  it("rejects a GA4 connection with no refresh token", () => {
    expect(() => parseGa4Secret(JSON.stringify({ propertyId: "480123456" }))).toThrow(/refreshToken/);
  });

  it("reads a well-formed YouTube connection", () => {
    const yt = { channelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ", refreshToken: REFRESH };
    expect(parseYoutubeSecret(serialiseYoutubeSecret(yt))).toEqual(yt);
  });

  /** Without the channel id the token could read whichever channel the
   *  Google account happens to own, not the one this business is. */
  it("rejects a YouTube connection with no channel id", () => {
    expect(() => parseYoutubeSecret(JSON.stringify({ refreshToken: REFRESH }))).toThrow(/channelId/);
  });

  it("rejects a Search Console connection with no site url", () => {
    expect(() => parseGscSecret(JSON.stringify({ refreshToken: REFRESH }))).toThrow(/siteUrl/);
  });

  it("rejects blank values as firmly as missing ones", () => {
    expect(() => parseGa4Secret(JSON.stringify({ propertyId: "   ", refreshToken: REFRESH }))).toThrow(
      /propertyId/,
    );
  });

  /**
   * A bare token is what someone pastes when they follow instructions written
   * for a single-field connect box. It must not be mistaken for a connection.
   */
  it("rejects a bare token that is not JSON at all", () => {
    expect(() => parseGa4Secret(REFRESH)).toThrow(/not valid JSON/);
  });

  it("round-trips what it serialises", () => {
    const ga4 = { propertyId: "480123456", refreshToken: REFRESH };
    expect(parseGa4Secret(serialiseGa4Secret(ga4))).toEqual(ga4);

    const gsc = { siteUrl: "https://dripfontein.co.za/", refreshToken: REFRESH };
    expect(parseGscSecret(serialiseGscSecret(gsc))).toEqual(gsc);
  });

  it("trims incidental whitespace around pasted values", () => {
    const ctx = parseGa4Secret(JSON.stringify({ propertyId: " 480123456 ", refreshToken: ` ${REFRESH} ` }));
    expect(ctx).toEqual({ propertyId: "480123456", refreshToken: REFRESH });
  });
});

describe("resolving a connection from the vault", () => {
  let alpha: Business;
  let beta: Business;

  beforeEach(async () => {
    await resetTestDb();
    alpha = await businesses.create({ name: "Alpha", slug: "alpha" });
    beta = await businesses.create({ name: "Beta", slug: "beta" });
  });

  afterAll(async () => {
    await closePool();
  });

  it("returns null for a business that has not connected Google", async () => {
    expect(await ga4ContextFor(alpha.id)).toBeNull();
    expect(await gscContextFor(alpha.id)).toBeNull();
  });

  it("returns the connection for a business that has", async () => {
    await credentials.put(alpha.id, "ga4", serialiseGa4Secret({ propertyId: "480123456", refreshToken: REFRESH }));
    expect(await ga4ContextFor(alpha.id)).toEqual({ propertyId: "480123456", refreshToken: REFRESH });
  });

  /**
   * The tenant rule, restated at the layer that hands tokens to Google. One
   * business connecting must never make another look connected — that would
   * mean querying ExpressBNB's property with Dripfontein's identity.
   */
  it("one business connecting does not connect another", async () => {
    await credentials.put(alpha.id, "ga4", serialiseGa4Secret({ propertyId: "480123456", refreshToken: REFRESH }));
    expect(await gscContextFor(alpha.id)).toBeNull();
    expect(await ga4ContextFor(beta.id)).toBeNull();
  });

  /**
   * Fails closed. A stored connection that cannot be parsed disables the
   * source rather than throwing through the ingest cycle and taking the other
   * two businesses' numbers down with it.
   */
  it("treats an unparseable stored connection as not connected", async () => {
    await credentials.put(alpha.id, "ga4", "whatever-was-pasted-here");
    expect(await ga4ContextFor(alpha.id)).toBeNull();
  });

  it("resolves a YouTube connection only for the business that made it", async () => {
    const yt = { channelId: "UCmVuy4vbQ8cVGUsWaPe3KFQ", refreshToken: REFRESH };
    await credentials.put(alpha.id, "youtube", serialiseYoutubeSecret(yt));
    expect(await youtubeContextFor(alpha.id)).toEqual(yt);
    expect(await youtubeContextFor(beta.id)).toBeNull();
    expect(await ga4ContextFor(alpha.id)).toBeNull();
  });
});
