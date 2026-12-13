import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret, parseMailKey } from "../src/mail/crypto";
import { nextOccurrence, retryDelayMs } from "../src/mail/recurrence";
import { renderHtml } from "../src/mail/transport";

test("secrets round-trip and use a fresh IV each time", () => {
  const key = randomBytes(32);
  const a = encryptSecret("abcd efgh ijkl mnop", key);
  const b = encryptSecret("abcd efgh ijkl mnop", key);
  assert.notEqual(a, b);
  assert.ok(!a.includes("abcd"));
  assert.equal(decryptSecret(a, key), "abcd efgh ijkl mnop");
});

test("tampered or wrong-key ciphertext is rejected", () => {
  const key = randomBytes(32);
  const sealed = encryptSecret("secret", key);
  assert.throws(() => decryptSecret(sealed, randomBytes(32)));
  const parts = sealed.split(":");
  parts[3] = Buffer.from("tampered").toString("base64");
  assert.throws(() => decryptSecret(parts.join(":"), key));
});

test("key parser accepts hex and base64 of 32 bytes only", () => {
  const raw = randomBytes(32);
  assert.deepEqual(parseMailKey(raw.toString("hex")), raw);
  assert.deepEqual(parseMailKey(raw.toString("base64")), raw);
  assert.throws(() => parseMailKey("too-short"));
});

test("monthly recurrence does not drift after short months", () => {
  const anchor = new Date("2026-01-31T09:00:00Z");
  assert.equal(nextOccurrence(anchor, "monthly", new Date("2026-01-31T09:00:01Z"))!.toISOString(), "2026-02-28T09:00:00.000Z");
  assert.equal(nextOccurrence(anchor, "monthly", new Date("2026-02-28T09:00:01Z"))!.toISOString(), "2026-03-31T09:00:00.000Z");
});

test("missed occurrences are skipped instead of replayed", () => {
  const anchor = new Date("2026-01-01T00:00:00Z");
  const next = nextOccurrence(anchor, "daily", new Date("2026-01-10T12:00:00Z"))!;
  assert.equal(next.toISOString(), "2026-01-11T00:00:00.000Z");
  assert.equal(nextOccurrence(anchor, "weekly", new Date("2026-01-20T00:00:00Z"))!.toISOString(), "2026-01-22T00:00:00.000Z");
});

test("yearly handles leap days and end dates stop the series", () => {
  const anchor = new Date("2024-02-29T08:00:00Z");
  assert.equal(nextOccurrence(anchor, "yearly", new Date("2024-03-01T00:00:00Z"))!.toISOString(), "2025-02-28T08:00:00.000Z");
  assert.equal(nextOccurrence(anchor, "daily", new Date("2024-03-01T00:00:00Z"), new Date("2024-03-01T00:00:00Z")), null);
  assert.equal(nextOccurrence(anchor, "none", new Date("2024-03-01T00:00:00Z")), null);
});

test("retry backoff grows and is capped", () => {
  assert.equal(retryDelayMs(1), 2 * 60_000);
  assert.equal(retryDelayMs(3), 8 * 60_000);
  assert.equal(retryDelayMs(20), 60 * 60_000);
});

test("rendered HTML escapes markup", () => {
  const html = renderHtml("<script>alert(1)</script>\nline2");
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("<br>"));
});
