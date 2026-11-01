"use client";
/**
 * Connect a business's vendor accounts.
 *
 * Per business, because that is how the credentials are stored — ExpressBNB's
 * Instagram token and Dripfontein's are different rows and must never be
 * confused for one another.
 *
 * Two rules this panel follows without exception. A secret is write-only: it is
 * typed once, sent once, and never read back, so there is no "show" toggle and
 * no populated field to copy from. And "connected" is reported by the server
 * from a row existing, never assumed locally after a successful POST — an
 * optimistic tick that outlives a failed write is how you end up believing an
 * account is live when it is not.
 */
import { useCallback, useEffect, useState } from "react";
import { Panel } from "../primitives";
import { api, type CredentialSummary } from "../../lib/api";
import { BUSINESS_BY_SLUG, type BusinessSlug } from "../../lib/businesses";

/**
 * One input in a connection form.
 *
 * `secret: false` marks a value that is not sensitive — a GA4 property id is
 * printed on a Google settings page. Those render as ordinary text so they can
 * be checked for typos, which matters: a mistyped property id produces a
 * connection that saves cleanly and then measures nothing.
 */
interface ConnectionField {
  key: string;
  label: string;
  secret: boolean;
}

interface ProviderSpec {
  id: string;
  label: string;
  /** What to paste, in the words the vendor uses for it. */
  secretLabel: string;
  hint: string;
  /** Set when the account cannot go live today however correct the secret is. */
  blocked?: string;
  /**
   * Set when the connection needs more than one value.
   *
   * Google is the case that needs it: a refresh token alone grants access to
   * nothing in particular, and a property id alone grants nothing at all. They
   * are stored as one credential so that disconnecting Google cannot leave a
   * stale property id behind to be paired with the next token.
   */
  fields?: ConnectionField[];
}

/** Every spec as a list of fields, so the form has one shape to render. */
function fieldsOf(spec: ProviderSpec): ConnectionField[] {
  return spec.fields ?? [{ key: "secret", label: spec.secretLabel, secret: true }];
}

/**
 * What actually goes to the server.
 *
 * A single-field provider sends the bare secret it always did. A multi-field
 * one sends JSON, which is the shape the server parses and refuses to store if
 * it is incomplete.
 */
function composeSecret(spec: ProviderSpec, values: Record<string, string>): string {
  if (!spec.fields) return (values.secret ?? "").trim();
  const entries = spec.fields.map((f) => [f.key, (values[f.key] ?? "").trim()] as const);
  return JSON.stringify(Object.fromEntries(entries));
}

/**
 * Grouped by how quickly each can actually start working, because that is the
 * order worth doing them in — not alphabetically, and not by how interesting
 * the platform is.
 */
const READY_NOW: ProviderSpec[] = [
  {
    id: "wordpress",
    label: "WordPress",
    secretLabel: "Application password",
    hint: "WP Admin → Users → Profile → Application Passwords. Works immediately.",
  },
  {
    id: "googleBusinessProfile",
    label: "Google Business Profile",
    secretLabel: "OAuth access token",
    hint: "Local SEO and review capture. Works immediately once authorised.",
  },
  {
    id: "sendgrid",
    label: "SendGrid",
    secretLabel: "API key",
    hint: "Transactional email. Works immediately.",
  },
  {
    id: "twilio",
    label: "Twilio",
    secretLabel: "Auth token",
    hint: "SMS. Works immediately.",
  },
];

const NEEDS_REVIEW: ProviderSpec[] = [
  {
    id: "instagram",
    label: "Instagram",
    secretLabel: "Page access token",
    hint: "Posting to a business account goes through the Meta Graph API.",
    blocked: "Meta app review required before publishing is permitted",
  },
  {
    id: "meta",
    label: "Facebook",
    secretLabel: "Page access token",
    hint: "Same Meta app and the same review as Instagram.",
    blocked: "Meta app review required before publishing is permitted",
  },
  {
    id: "tiktok",
    label: "TikTok",
    secretLabel: "Access token",
    hint: "Drafts queue for approval meanwhile.",
    blocked: "Posting deferred to its own approval track — store the token now if you have it",
  },
];

/**
 * Google — one consent, both sources.
 *
 * Unlike every other row, nothing secret is typed here. The owner supplies the
 * two public identifiers, Google mints the refresh token, and the server's
 * callback writes it straight to the vault — so the token never passes through
 * this browser at all. That is the point of the flow: the alternative was
 * minting tokens by hand in Google's OAuth Playground, which is both fiddly
 * and teaches the habit of pasting long-lived credentials around.
 */
function GoogleRow({
  connectedGa4, connectedGsc, slug, onChanged,
}: {
  connectedGa4: CredentialSummary | undefined;
  connectedGsc: CredentialSummary | undefined;
  slug: BusinessSlug;
  onChanged: () => Promise<void>;
}) {
  const [propertyId, setPropertyId] = useState("");
  const [siteUrl, setSiteUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const anything = propertyId.trim().length > 0 || siteUrl.trim().length > 0;

  const start = async () => {
    if (!anything) return;
    setBusy(true);
    setError(null);
    try {
      const url = await api.startGoogleConnect(slug, {
        ...(propertyId.trim() ? { ga4PropertyId: propertyId.trim() } : {}),
        ...(siteUrl.trim() ? { gscSiteUrl: siteUrl.trim() } : {}),
      });
      // Full navigation, not a popup: consent screens routinely refuse to run
      // in one, and a blocked popup is a dead end with no error to show.
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not start the connection");
      setBusy(false);
    }
  };

  const disconnect = async (provider: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.disconnect(slug, provider);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not disconnect");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
      <div className="between" style={{ gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>Google — Analytics &amp; Search Console</span>
          {connectedGa4
            ? <span className="badge b-green">GA4 connected</span>
            : <span className="badge b-grey">GA4 not connected</span>}
          {connectedGsc
            ? <span className="badge b-green">Search Console connected</span>
            : <span className="badge b-grey">Search Console not connected</span>}
        </span>
        <span className="row" style={{ gap: 6 }}>
          {connectedGa4 && (
            <button className="btn" style={{ height: 28, paddingInline: 10, fontSize: 12 }}
              disabled={busy} onClick={() => disconnect("ga4")}>
              Disconnect GA4
            </button>
          )}
          {connectedGsc && (
            <button className="btn" style={{ height: 28, paddingInline: 10, fontSize: 12 }}
              disabled={busy} onClick={() => disconnect("searchConsole")}>
              Disconnect Search Console
            </button>
          )}
        </span>
      </div>

      <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.45, marginBottom: 8 }}>
        Fill in whichever you have and authorise once — Google covers both in a single consent.
        Nothing secret is typed here; the token is issued by Google and stored server-side.
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <input
          type="text"
          value={propertyId}
          disabled={busy}
          onChange={(e) => setPropertyId(e.target.value)}
          placeholder="GA4 property id — the bare number, e.g. 480123456"
          aria-label="GA4 property id"
          autoComplete="off"
          spellCheck={false}
          style={{ width: "100%", minWidth: 0, height: 32, fontSize: 12.5 }}
        />
        <input
          type="text"
          value={siteUrl}
          disabled={busy}
          onChange={(e) => setSiteUrl(e.target.value)}
          placeholder="Search Console property — e.g. sc-domain:example.co.za"
          aria-label="Search Console site URL"
          autoComplete="off"
          spellCheck={false}
          style={{ width: "100%", minWidth: 0, height: 32, fontSize: 12.5 }}
        />
        <button
          className="btn btn-primary"
          style={{ height: 32, paddingInline: 13, fontSize: 12, alignSelf: "flex-start" }}
          disabled={busy || !anything}
          onClick={start}
        >
          {busy ? "…" : connectedGa4 ?? connectedGsc ? "Reconnect with Google" : "Connect with Google"}
        </button>
      </div>

      {error && (
        <div style={{ fontSize: 11.5, marginTop: 6, color: "var(--neg)" }} role="alert">{error}</div>
      )}
    </div>
  );
}

/**
 * YouTube, as its own consent rather than a third box on the Google row.
 *
 * It asks for upload — the one write permission in this file — and folding it
 * into the websites' read-only analytics consent would hand every business a
 * grant to post videos it never needed. Uploads still wait for approval.
 */
function YoutubeRow({
  connected, slug, defaultChannelId, onChanged,
}: {
  connected: CredentialSummary | undefined;
  slug: BusinessSlug;
  defaultChannelId: string;
  onChanged: () => Promise<void>;
}) {
  const [channelId, setChannelId] = useState(defaultChannelId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const valid = /^UC[A-Za-z0-9_-]{22}$/.test(channelId.trim());

  const start = async () => {
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      window.location.href = await api.startGoogleConnect(slug, { youtubeChannelId: channelId.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not start the connection");
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.disconnect(slug, "youtube");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not disconnect");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
      <div className="between" style={{ gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <span className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>YouTube</span>
          {connected
            ? <span className="badge b-green">Channel connected</span>
            : <span className="badge b-grey">Not connected</span>}
        </span>
        {connected && (
          <button className="btn" style={{ height: 28, paddingInline: 10, fontSize: 12 }}
            disabled={busy} onClick={disconnect}>
            Disconnect YouTube
          </button>
        )}
      </div>

      <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.45, marginBottom: 8 }}>
        Sign in with the Google account that owns the channel. This reads the channel and its analytics,
        and allows uploads — every video still waits for your approval before it is posted.
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <input
          type="text"
          value={channelId}
          disabled={busy}
          onChange={(e) => setChannelId(e.target.value)}
          placeholder="Channel id — starts with UC, e.g. UCmVuy4vbQ8cVGUsWaPe3KFQ"
          aria-label="YouTube channel id"
          autoComplete="off"
          spellCheck={false}
          style={{ width: "100%", minWidth: 0, height: 32, fontSize: 12.5 }}
        />
        <button
          className="btn btn-primary"
          style={{ height: 32, paddingInline: 13, fontSize: 12, alignSelf: "flex-start" }}
          disabled={busy || !valid}
          onClick={start}
        >
          {busy ? "…" : connected ? "Reconnect YouTube" : "Connect YouTube"}
        </button>
      </div>

      {error && (
        <div style={{ fontSize: 11.5, marginTop: 6, color: "var(--neg)" }} role="alert">{error}</div>
      )}
    </div>
  );
}

function Row({
  spec, connected, slug, onChanged,
}: {
  spec: ProviderSpec;
  connected: CredentialSummary | undefined;
  slug: BusinessSlug;
  onChanged: () => Promise<void>;
}) {
  const fields = fieldsOf(spec);
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Every field is required. A half-filled Google connection is exactly what
  // the server refuses, so there is no reason to let it be sent.
  const complete = fields.every((f) => (values[f.key] ?? "").trim().length > 0);

  const submit = async () => {
    if (!complete) return;
    setBusy(true);
    setError(null);
    try {
      await api.connect(slug, spec.id, composeSecret(spec, values));
      // Clear immediately — the values are stored and must not linger in a
      // field where a screenshot or a shoulder would catch them.
      setValues({});
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not save");
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.disconnect(slug, spec.id);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not disconnect");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ padding: "12px 0", borderBottom: "1px solid var(--border)" }}>
      <div className="between" style={{ gap: 10, marginBottom: 6, flexWrap: "wrap" }}>
        <span className="row" style={{ gap: 8 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{spec.label}</span>
          {connected
            ? <span className="badge b-green">connected</span>
            : <span className="badge b-grey">not connected</span>}
          {spec.blocked && <span className="badge b-amber">needs approval</span>}
        </span>
        {connected && (
          <button
            className="btn"
            style={{ height: 28, paddingInline: 10, fontSize: 12 }}
            disabled={busy}
            onClick={disconnect}
          >
            Disconnect
          </button>
        )}
      </div>

      <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.4, marginBottom: 8 }}>
        {spec.hint}
        {spec.blocked && <><br />{spec.blocked}.</>}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {fields.map((field) => (
          <input
            key={field.key}
            type={field.secret ? "password" : "text"}
            value={values[field.key] ?? ""}
            disabled={busy}
            onChange={(e) => setValues((prev) => ({ ...prev, [field.key]: e.target.value }))}
            placeholder={connected ? `Replace ${field.label.toLowerCase()}` : field.label}
            aria-label={`${spec.label} ${field.label}`}
            autoComplete="off"
            spellCheck={false}
            style={{ width: "100%", minWidth: 0, height: 32, fontSize: 12.5 }}
          />
        ))}
        <button
          className="btn btn-primary"
          style={{ height: 32, paddingInline: 13, fontSize: 12, alignSelf: "flex-start" }}
          disabled={busy || !complete}
          onClick={submit}
        >
          {busy ? "…" : connected ? "Rotate" : "Connect"}
        </button>
      </div>

      {connected && (
        <div className="muted" style={{ fontSize: 11, marginTop: 6 }}>
          Stored {new Date(connected.rotatedAt ?? connected.connectedAt).toLocaleDateString()}
          {connected.rotatedAt ? " (rotated)" : ""} · encrypted, never shown again
        </div>
      )}

      {error && (
        <div style={{ fontSize: 11.5, marginTop: 6, color: "var(--neg)" }} role="alert">{error}</div>
      )}
    </div>
  );
}

export function ConnectAccounts({ slug }: { slug: BusinessSlug }) {
  const [available, setAvailable] = useState(true);
  const [reason, setReason] = useState<string | null>(null);
  const [stored, setStored] = useState<CredentialSummary[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api.credentials(slug);
      setAvailable(res.available);
      setReason(res.reason ?? null);
      setStored(res.credentials);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not load");
    }
  }, [slug]);

  useEffect(() => {
    void load();
  }, [load]);

  const byProvider = new Map(stored.map((c) => [c.provider, c]));
  const business = BUSINESS_BY_SLUG[slug];

  /**
   * What the Google callback redirected back with.
   *
   * Read from the URL rather than kept in state because the round trip leaves
   * and re-enters the app — there is no component still mounted to remember.
   */
  const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const connectedParam = params?.get("connected");
  const reasonParam = params?.get("reason");

  return (
    <Panel
      title="Connected accounts"
      right={<span className="muted" style={{ fontSize: 12 }}>{business.short}</span>}
    >
      {error && (
        <div style={{ fontSize: 12.5, color: "var(--neg)", marginBottom: 10 }} role="alert">{error}</div>
      )}

      {connectedParam && connectedParam !== "error" && (
        <div
          role="status"
          style={{
            padding: "10px 12px", borderRadius: 10, marginBottom: 10, fontSize: 12.5,
            background: "var(--tint-green, var(--tint-grey))",
          }}
        >
          Google connected. Measurements for {business.short} are being pulled now — the first
          numbers appear once the ingest task finishes.
        </div>
      )}

      {connectedParam === "error" && (
        <div
          role="alert"
          style={{
            padding: "10px 12px", borderRadius: 10, marginBottom: 10, fontSize: 12.5,
            background: "var(--tint-grey)", color: "var(--neg)",
          }}
        >
          {reasonParam ?? "The Google connection did not complete."}
        </div>
      )}

      {!available ? (
        <div
          style={{
            padding: "12px 14px", borderRadius: 10, background: "var(--tint-grey)",
            fontSize: 12.5, lineHeight: 1.5,
          }}
        >
          {reason ?? "Credential storage is not configured."}
          <div className="muted" style={{ marginTop: 6 }}>
            Until then, providers read their keys from <code style={{ fontFamily: "var(--font-mono)" }}>.env</code> as
            before — connecting per business is what needs the key.
          </div>
        </div>
      ) : (
        <>
          <div className="muted" style={{ fontSize: 12, marginBottom: 10, lineHeight: 1.45 }}>
            Secrets are encrypted before they are stored and are never displayed again — to
            change one, paste a new one. Each is held against {business.short} alone.
          </div>

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".07em", color: "var(--text-2)", marginTop: 6 }}>
            Measurement — do this first, every number depends on it
          </div>
          <GoogleRow
            connectedGa4={byProvider.get("ga4")}
            connectedGsc={byProvider.get("searchConsole")}
            slug={slug}
            onChanged={load}
          />
          {(BUSINESS_BY_SLUG[slug].youtubeChannelId || byProvider.get("youtube")) && (
            <YoutubeRow
              connected={byProvider.get("youtube")}
              slug={slug}
              defaultChannelId={BUSINESS_BY_SLUG[slug].youtubeChannelId ?? ""}
              onChanged={load}
            />
          )}

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".07em", color: "var(--text-2)", marginTop: 16 }}>
            Works today
          </div>
          {READY_NOW.map((spec) => (
            <Row key={spec.id} spec={spec} connected={byProvider.get(spec.id)} slug={slug} onChanged={load} />
          ))}

          <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: ".07em", color: "var(--text-2)", marginTop: 16 }}>
            Social — token can be stored now, publishing waits on Meta
          </div>
          {NEEDS_REVIEW.map((spec) => (
            <Row key={spec.id} spec={spec} connected={byProvider.get(spec.id)} slug={slug} onChanged={load} />
          ))}
        </>
      )}
    </Panel>
  );
}
