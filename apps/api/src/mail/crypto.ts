import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Accepts 64 hex characters or base64 that decodes to exactly 32 bytes. */
export function parseMailKey(raw: string): Buffer {
  const value = raw.trim();
  const key = /^[0-9a-fA-F]{64}$/.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (key.length !== 32) {
    throw new Error("MAIL_ENCRYPTION_KEY must be 32 bytes (64 hex characters or base64).");
  }
  return key;
}

export function encryptSecret(plaintext: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["v1", iv.toString("base64"), tag.toString("base64"), ciphertext.toString("base64")].join(":");
}

export function decryptSecret(envelope: string, key: Buffer): string {
  const [version, iv, tag, ciphertext] = envelope.split(":");
  if (version !== "v1" || !iv || !tag || !ciphertext) throw new Error("Unsupported secret envelope.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64")), decipher.final()]).toString("utf8");
}
