/**
 * Which Facebook Page a business posts to.
 *
 * Each business holds its own Page id and Page token in `.env`, under the
 * business's prefix (`EXPRESSBNB_META_PAGE_ID`, `NOVAVIDA_META_ACCESS_TOKEN`).
 * There is deliberately no fallback to the shared META_PAGE_ID: a business with
 * no Page of its own must not post to someone else's.
 *
 * Read from process.env on every call rather than captured at boot, so a token
 * replaced in .env is picked up on the next restart without code changes and
 * tests can stub it.
 */

export interface MetaPage {
  pageId: string;
  accessToken: string;
}

const PAGE_ID_SUFFIX = "_META_PAGE_ID";
const TOKEN_SUFFIX = "_META_ACCESS_TOKEN";

/** `orch-co` → `ORCH_CO`. Matches the `envPrefix` in each business.json. */
export function envPrefixFor(slug: string): string {
  return slug.toUpperCase().replace(/[^A-Z0-9]+/g, "_");
}

const read = (key: string): string | undefined => {
  const v = process.env[key]?.trim();
  return v ? v : undefined;
};

export function metaPageFor(slug: string): MetaPage | null {
  const prefix = envPrefixFor(slug);
  const pageId = read(`${prefix}${PAGE_ID_SUFFIX}`);
  const accessToken = read(`${prefix}${TOKEN_SUFFIX}`);
  return pageId && accessToken ? { pageId, accessToken } : null;
}

/** True when at least one business has a complete Page connection. */
export function anyMetaPageConfigured(): boolean {
  return Object.keys(process.env)
    .filter((k) => k.endsWith(PAGE_ID_SUFFIX) && k !== "META_PAGE_ID")
    .some((k) => metaPageFor(k.slice(0, -PAGE_ID_SUFFIX.length)) !== null);
}
