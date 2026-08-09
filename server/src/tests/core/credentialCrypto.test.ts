/**
 * Credential encryption.
 *
 * This protects roughly eighteen vendor secrets across three businesses — the
 * tokens that can post to your brands. The property that matters most is not
 * that encryption works but that *failure* works: a wrong key, a tampered
 * ciphertext or a swapped row must fail closed, never fall through to
 * something usable.
 */
import { describe, it, expect } from "vitest";
import { encryptSecret, decryptSecret, deriveKey } from "../../core/security/credentialCrypto.js";

// Two distinct 32-byte hex keys.
const KEY_A = deriveKey("3f9c1d7a48e25b60c9af13de8072b4e5a6d0f82c7b91e34a5d6c8f0b2e714a91");
const KEY_B = deriveKey("8b2e4f091a7c63d5e08f2b6a4d19c73e5f0a8c261b9d47e3a0c5f8b16d29e742");

const SECRET = "EAAG9ZBk...a-real-looking-meta-page-token";

describe("credential encryption", () => {
  it("round-trips a secret", () => {
    const sealed = encryptSecret(SECRET, KEY_A);
    expect(decryptSecret(sealed, KEY_A)).toBe(SECRET);
  });

  it("never stores the plaintext in the ciphertext", () => {
    const sealed = encryptSecret(SECRET, KEY_A);
    expect(sealed.ciphertext.toString("utf8")).not.toContain("EAAG9ZBk");
    expect(sealed.ciphertext.toString("hex")).not.toContain(Buffer.from(SECRET).toString("hex"));
  });

  it("produces a different ciphertext every time for the same input", () => {
    // A fresh IV per encryption. Without it, two businesses using the same
    // token would produce identical rows — visible equality of secrets.
    const one = encryptSecret(SECRET, KEY_A);
    const two = encryptSecret(SECRET, KEY_A);
    expect(one.iv.equals(two.iv)).toBe(false);
    expect(one.ciphertext.equals(two.ciphertext)).toBe(false);
    expect(decryptSecret(one, KEY_A)).toBe(decryptSecret(two, KEY_A));
  });

  it("fails closed on the wrong key — never returns partial plaintext", () => {
    const sealed = encryptSecret(SECRET, KEY_A);
    expect(() => decryptSecret(sealed, KEY_B)).toThrow(/could not be decrypted/i);
  });

  it("rejects a tampered ciphertext rather than decrypting garbage", () => {
    const sealed = encryptSecret(SECRET, KEY_A);
    const tampered = { ...sealed, ciphertext: Buffer.from(sealed.ciphertext) };
    // Flip one bit. Indexed assignment is unsafe under
    // noUncheckedIndexedAccess, so go through the explicit buffer API.
    tampered.ciphertext.writeUInt8(tampered.ciphertext.readUInt8(0) ^ 0xff, 0);
    expect(() => decryptSecret(tampered, KEY_A)).toThrow(/could not be decrypted/i);
  });

  it("rejects a tampered auth tag", () => {
    const sealed = encryptSecret(SECRET, KEY_A);
    const tampered = { ...sealed, tag: Buffer.from(sealed.tag) };
    tampered.tag.writeUInt8(tampered.tag.readUInt8(0) ^ 0xff, 0);
    expect(() => decryptSecret(tampered, KEY_A)).toThrow(/could not be decrypted/i);
  });

  it("rejects an IV swapped in from another record", () => {
    // Mixing parts of two rows must not produce a readable secret.
    const one = encryptSecret(SECRET, KEY_A);
    const two = encryptSecret("a different secret entirely", KEY_A);
    expect(() => decryptSecret({ ...one, iv: two.iv }, KEY_A)).toThrow(/could not be decrypted/i);
  });

  it("never puts the secret or the key in the error message", () => {
    const sealed = encryptSecret(SECRET, KEY_A);
    try {
      decryptSecret(sealed, KEY_B);
      throw new Error("should have thrown");
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      expect(message).not.toContain("EAAG9ZBk");
      expect(message).not.toContain(KEY_A.toString("hex"));
      expect(message).not.toContain(KEY_B.toString("hex"));
    }
  });

  it("refuses an empty secret", () => {
    // An empty credential is always a bug upstream, and storing one produces a
    // provider that looks configured and fails at the vendor.
    expect(() => encryptSecret("", KEY_A)).toThrow(/empty/i);
  });

  describe("deriveKey", () => {
    it("rejects a key that is too short to be random", () => {
      expect(() => deriveKey("tooshort")).toThrow(/64 hex characters/i);
    });

    it("rejects a non-hex key", () => {
      // Silently hashing a passphrase into a key would accept "password" and
      // give the false impression of 256 bits behind it.
      expect(() => deriveKey("z".repeat(64))).toThrow(/hex/i);
    });

    it("rejects an obvious placeholder", () => {
      expect(() => deriveKey("0".repeat(64))).toThrow(/placeholder/i);
    });

    it("accepts a real 32-byte hex key", () => {
      expect(deriveKey("3f9c1d7a48e25b60c9af13de8072b4e5a6d0f82c7b91e34a5d6c8f0b2e714a91"))
        .toHaveLength(32);
    });
  });
});
