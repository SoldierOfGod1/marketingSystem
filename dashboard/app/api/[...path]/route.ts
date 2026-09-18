/**
 * Server-side API proxy.
 *
 * The browser calls same-origin `/api/*`; this handler forwards to the backend
 * and injects `x-api-key` here, on the server. The key is read from `API_KEY`
 * (note: *not* `NEXT_PUBLIC_`), so it is never included in the client bundle.
 *
 * This replaces the previous next.config rewrites, which cannot add headers.
 */
import { NextResponse } from "next/server";

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const API_KEY = process.env.API_KEY;

/** Hop-by-hop and length headers must not be copied onto the new response. */
const STRIPPED = new Set(["content-encoding", "content-length", "transfer-encoding", "connection"]);

async function proxy(req: Request, path: string[]): Promise<Response> {
  if (!API_KEY) {
    return NextResponse.json(
      { ok: false, error: "dashboard is missing API_KEY — see .env.example" },
      { status: 500 },
    );
  }

  // A catch-all segment can decode to a value containing `/` or `..` (via
  // `%2F`), and URL normalisation would then resolve the target outside /api —
  // reaching backend routes while still carrying the injected key.
  if (path.some((segment) => segment.includes("/") || segment.includes("\\") || segment === "..")) {
    return NextResponse.json({ ok: false, error: "invalid path" }, { status: 400 });
  }

  const target = new URL(`${API_URL}/api/${path.map(encodeURIComponent).join("/")}`);
  target.search = new URL(req.url).search;

  const headers: Record<string, string> = { "x-api-key": API_KEY };
  const contentType = req.headers.get("content-type");
  if (contentType) headers["content-type"] = contentType;

  // Which business the request is answered for. Forwarded rather than pinned
  // here because the portfolio view legitimately reads several in turn; the
  // backend still 404s an unknown slug, so this cannot widen access.
  const businessSlug = req.headers.get("x-business-slug");
  if (businessSlug) headers["x-business-slug"] = businessSlug;

  // Lets the video player seek without downloading the whole file first.
  const range = req.headers.get("range");
  if (range) headers["range"] = range;

  // `fetch` sets no forwarding header, so without this every dashboard user
  // shares one rate-limit bucket. Only honoured when the backend is configured
  // with TRUST_PROXY_HOPS>0, which is valid only if it sits behind this proxy.
  const clientIp = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (clientIp) headers["x-forwarded-for"] = clientIp;

  try {
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: req.method === "GET" || req.method === "HEAD" ? undefined : await req.text(),
      cache: "no-store",
    });

    // Streamed bytes, not text: post images and video pass through here too.
    // Decoding them as UTF-8 would corrupt them, and buffering a 40 MB video
    // would hold it all in memory.
    const body = upstream.body;
    const out = new Headers();
    upstream.headers.forEach((value, key) => {
      if (!STRIPPED.has(key.toLowerCase())) out.set(key, value);
    });

    return new NextResponse(body, { status: upstream.status, headers: out });
  } catch (error) {
    // Surface a real reason instead of a generic failure — the dashboard
    // previously swallowed this and always blamed a stopped server.
    const reason = error instanceof Error ? error.message : "unknown error";
    return NextResponse.json({ ok: false, error: `cannot reach API at ${API_URL}: ${reason}` }, { status: 502 });
  }
}

export async function GET(req: Request, ctx: { params: { path: string[] } }) {
  return proxy(req, ctx.params.path);
}

export async function POST(req: Request, ctx: { params: { path: string[] } }) {
  return proxy(req, ctx.params.path);
}

export const dynamic = "force-dynamic";
