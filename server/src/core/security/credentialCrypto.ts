/**
 * Credential encryption — AES-256-GCM.
 *
 * Roughly eighteen vendor secrets across three businesses live in the
 * `credentials` table, several of which can post to a real brand. This module
 * is the only thing standing between a database dump and those tokens.
 *
 * GCM rather than CBC because it authenticates as well as encrypts: a tampered
 * ciphertext fails verification instead of decrypting into plausible garbage
 * that a caller might then hand to a vendor.
 *
 * Every failure path throws the same opaque error. There is deliberately no
 * "return null and let the caller decide" — a decrypt failure means the key is
 * wrong or the row was tampered with, and in both cases the correct outcome is
 * that the provider goes dark and the owner is told to reconnect. A fallback
 * to plaintext is the bug this design exists to make unwritable.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
/** 96 bits — the size GCM is specified for, and the size it is fastest at. */
const IV_BYTES = 12;
const KEY_HEX_LENGTH = 64;

/** What gets stored. Three separate columns, never concatenated into one blob. */
export interface SealedSecret {
  ciphertext: Buffer;
  iv: Buffer;
  tag: Buffer;
}

/**
 * Deliberately uninformative. A decrypt failure has exactly three causes — a
 * rotated key, a corrupted row, a tampered row — and telling an attacker which
 * one they hit is a free oracle. The operational detail belongs in the logs,
 * with the business id, not in the exception.
 */
const OPAQUE_FAILURE = "credential could not be decrypted";

/** Placeholders long enough to pass a length check but with no entropy. */
const PLACEHOLDER = /^(0+|f+|1+|(0123456789abcdef)+|(deadbeef)+)$/i;

/**
 * Validates and decodes the master key.
 *
 * A passphrase is not accepted, and is not quietly hashed into a key either:
 * accepting "password" and stretching it would present 256 bits of security
 * that is not there. It must be 32 bytes of real randomness —
 * `openssl rand -hex 32`.
 */
export function deriveKey(hex: string): Buffer {
  if (hex.length !== KEY_HEX_LENGTH) {
    throw new Error(
      `CREDENTIAL_KEY must be exactly ${KEY_HEX_LENGTH} hex characters (32 bytes) — generate one with: openssl rand -hex 32`,
    );
  }
  if (!/^[0-9a-f]+$/i.test(hex)) {
    throw new Error("CREDENTIAL_KEY must be hex — generate one with: openssl rand -hex 32");
  }
  if (PLACEHOLDER.test(hex)) {
    throw new Error("CREDENTIAL_KEY looks like a placeholder — generate one with: openssl rand -hex 32");
  }
  return Buffer.from(hex, "hex");
}

/**
 * Encrypts one secret under a fresh IV.
 *
 * The IV is per-record and never reused. Reusing an IV under the same key
 * breaks GCM badly — it leaks the XOR of the two plaintexts — and the case
 * that would trigger it here is mundane: two businesses configuring the same
 * vendor with the same token.
 */
export function encryptSecret(plaintext: string, key: Buffer): SealedSecret {
  if (!plaintext) {
    throw new Error("refusing to encrypt an empty secret");
  }

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);

  return { ciphertext, iv, tag: cipher.getAuthTag() };
}

/** Decrypts, or throws. There is no third outcome by design. */
export function decryptSecret(sealed: SealedSecret, key: Buffer): string {
  try {
    const decipher = createDecipheriv(ALGORITHM, key, sealed.iv);
    decipher.setAuthTag(sealed.tag);
    return Buffer.concat([decipher.update(sealed.ciphertext), decipher.final()]).toString("utf8");
  } catch {
    // The underlying error is swallowed on purpose: node's GCM messages are
    // uninformative anyway, and rethrowing them risks including buffer
    // contents in a stack trace that ends up in a log.
    throw new Error(OPAQUE_FAILURE);
  }
}
