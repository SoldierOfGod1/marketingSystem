/**
 * The credential vault, scoped to a business.
 *
 * Vendor secrets live here encrypted; the master key lives in CREDENTIAL_KEY,
 * outside the database, so a stolen dump is not a stolen set of tokens.
 *
 * The shape of this module is the security control. There is no `get` that
 * returns a secret to a caller who merely asks — `reveal` exists, is named to
 * be conspicuous in a diff, and is called only by the provider layer when it is
 * about to make a vendor request. Everything the dashboard needs is served by
 * `list`, which returns metadata and never touches the ciphertext.
 *
 * Connection status is derived from a row existing, not from anything a caller
 * asserts, so "connected" cannot drift from "we hold a usable secret".
 */
import { nanoid } from "nanoid";
import { query, queryOne } from "../pg.js";
import { iso, isoRequired } from "../rows.js";
import { config } from "../../config.js";
import { createLogger } from "../../logger.js";
import { deriveKey, encryptSecret, decryptSecret } from "../../core/security/credentialCrypto.js";

const log = createLogger("data:credentials");

/** What the dashboard is allowed to see: that a secret exists, never what it is. */
export interface CredentialSummary {
  provider: string;
  connectedAt: string;
  rotatedAt: string | null;
}

interface MetaRow {
  provider: string;
  created_at: Date;
  rotated_at: Date | null;
}

interface SecretRow {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
}

const VAULT_UNAVAILABLE =
  "CREDENTIAL_KEY is not configured — add one to .env (openssl rand -hex 32) to store credentials";

/** Thrown when the vault is asked to work without a master key. */
export class VaultUnavailableError extends Error {
  constructor() {
    super(VAULT_UNAVAILABLE);
    this.name = "VaultUnavailableError";
  }
}

/** True when a master key is present, so callers can degrade rather than throw. */
export function vaultAvailable(): boolean {
  return Boolean(config.credentialKey);
}

function masterKey(): Buffer {
  if (!config.credentialKey) throw new VaultUnavailableError();
  // Validated at boot by assertSecurityConfig; re-derived here rather than
  // cached so a key correction does not require remembering to clear state.
  return deriveKey(config.credentialKey);
}

export const credentials = {
  /** Metadata for every credential this business holds. Never the secrets. */
  async list(businessId: string): Promise<CredentialSummary[]> {
    const rows = await query<MetaRow>(
      `SELECT provider, created_at, rotated_at FROM credentials
        WHERE business_id = $1 ORDER BY provider`,
      [businessId],
    );
    return rows.map((r) => ({
      provider: r.provider,
      connectedAt: isoRequired(r.created_at),
      rotatedAt: iso(r.rotated_at),
    }));
  },

  /**
   * Stores or rotates one credential.
   *
   * Rotation overwrites in place rather than appending a version: keeping old
   * ciphertext around means keeping a working token for an account someone
   * believed they had disconnected.
   */
  async put(businessId: string, provider: string, secret: string): Promise<CredentialSummary> {
    const sealed = encryptSecret(secret, masterKey());

    const row = await queryOne<MetaRow>(
      `INSERT INTO credentials (id, business_id, provider, ciphertext, iv, tag)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (business_id, provider) DO UPDATE
         SET ciphertext = EXCLUDED.ciphertext,
             iv         = EXCLUDED.iv,
             tag        = EXCLUDED.tag,
             rotated_at = now()
       RETURNING provider, created_at, rotated_at`,
      [nanoid(), businessId, provider, sealed.ciphertext, sealed.iv, sealed.tag],
    );
    if (!row) throw new Error("credential upsert returned no row");

    // The provider name is safe to log; the secret is never touched here.
    log.info("credential stored", { businessId, provider, rotated: row.rotated_at !== null });

    return {
      provider: row.provider,
      connectedAt: isoRequired(row.created_at),
      rotatedAt: iso(row.rotated_at),
    };
  },

  /**
   * Decrypts one secret for immediate use by the provider layer.
   *
   * Returns null when this business has no credential for the provider, which
   * is the ordinary "not connected" case. A row that exists but will not
   * decrypt is different and throws: the key has rotated or the row was
   * tampered with, and continuing as though the account were simply
   * unconfigured would hide that.
   */
  async reveal(businessId: string, provider: string): Promise<string | null> {
    const row = await queryOne<SecretRow>(
      `SELECT ciphertext, iv, tag FROM credentials WHERE business_id = $1 AND provider = $2`,
      [businessId, provider],
    );
    if (!row) return null;

    try {
      return decryptSecret(row, masterKey());
    } catch (err) {
      // Logged with enough context to act on and nothing that would leak the
      // secret — the message from credentialCrypto is deliberately opaque.
      log.error("credential decrypt failed — provider disabled", {
        businessId,
        provider,
        error: err instanceof Error ? err.message : "unknown",
      });
      throw err;
    }
  },

  /** Forgets a credential. The account is disconnected the moment this returns. */
  async remove(businessId: string, provider: string): Promise<boolean> {
    const rows = await query<{ provider: string }>(
      `DELETE FROM credentials WHERE business_id = $1 AND provider = $2 RETURNING provider`,
      [businessId, provider],
    );
    const removed = rows.length > 0;
    if (removed) log.info("credential removed", { businessId, provider });
    return removed;
  },
};
