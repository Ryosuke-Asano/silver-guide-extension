import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { computeSignature, verifySignature } from "./signature.ts";
import { registerLineWebhook, type WebhookBody } from "./webhook.ts";

const SECRET = "test-channel-secret";

/** 日本語・改行・エスケープ・スラッシュを含む本文（整形すると署名が変わる形）。 */
const BODY = `{"destination":"U0","events":[{"type":"message","webhookEventId":"01ABC","message":{"type":"text","text":"開始コード：abcdefgh23\\n\\"引用\\" \\u3042 a\\/b"},"source":{"type":"user","userId":"U123"}}]}`;

function setup(secret: string | null = SECRET) {
  const accepted: WebhookBody[] = [];
  const app = new Hono();
  registerLineWebhook(app, { channelSecret: secret, accept: (b) => accepted.push(b) });
  const post = (body: string | Uint8Array, signature?: string) =>
    app.request("/api/line/webhook", {
      method: "POST",
      headers: { "content-type": "application/json", ...(signature ? { "x-line-signature": signature } : {}) },
      body,
    });
  return { accepted, post };
}

describe("verifySignature", () => {
  it("accepts the signature of the exact bytes", () => {
    const raw = new TextEncoder().encode(BODY);
    expect(verifySignature(SECRET, raw, computeSignature(SECRET, raw))).toBe(true);
  });

  it("matches a known HMAC-SHA256 vector", () => {
    expect(computeSignature("key", new TextEncoder().encode("The quick brown fox jumps over the lazy dog"))).toBe(
      "97yD9DBThCSxMpjmqm+xQ+9NWaFJRhdZl0edvC0aPNg=",
    );
  });

  it("rejects missing, malformed or wrong signatures", () => {
    const raw = new TextEncoder().encode(BODY);
    expect(verifySignature(SECRET, raw, undefined)).toBe(false);
    expect(verifySignature(SECRET, raw, "")).toBe(false);
    expect(verifySignature(SECRET, raw, "not base64 ***")).toBe(false);
    expect(verifySignature("other-secret", raw, computeSignature(SECRET, raw))).toBe(false);
    expect(verifySignature("", raw, computeSignature("", raw))).toBe(false);
  });
});

describe("POST /api/line/webhook (SG-08)", () => {
  it("accepts a correctly signed body with Japanese, newlines and escapes", async () => {
    const { accepted, post } = setup();
    const res = await post(BODY, computeSignature(SECRET, new TextEncoder().encode(BODY)));
    expect(res.status).toBe(200);
    expect(accepted).toHaveLength(1);
    expect(accepted[0]!.events[0]).toMatchObject({ webhookEventId: "01ABC" });
  });

  it("verifies the raw bytes, not a re-serialized JSON", async () => {
    const { accepted, post } = setup();
    const reformatted = JSON.stringify(JSON.parse(BODY)); // 意味は同じでもバイト列が違う
    expect(reformatted).not.toBe(BODY);
    const res = await post(reformatted, computeSignature(SECRET, new TextEncoder().encode(BODY)));
    expect(res.status).toBe(401);
    expect(accepted).toEqual([]);
  });

  it("rejects a body changed by one byte", async () => {
    const { accepted, post } = setup();
    const signature = computeSignature(SECRET, new TextEncoder().encode(BODY));
    const tampered = new TextEncoder().encode(BODY);
    tampered[tampered.length - 3] = tampered[tampered.length - 3]! ^ 1;
    expect((await post(tampered, signature)).status).toBe(401);
    expect(accepted).toEqual([]);
  });

  it("rejects requests without a signature or signed with another secret", async () => {
    const { accepted, post } = setup();
    expect((await post(BODY)).status).toBe(401);
    expect((await post(BODY, computeSignature("wrong-secret", new TextEncoder().encode(BODY)))).status).toBe(401);
    expect(accepted).toEqual([]);
  });

  it("answers a signed empty event list (LINE's verify button) without side effects", async () => {
    const { accepted, post } = setup();
    const empty = `{"destination":"U0","events":[]}`;
    const res = await post(empty, computeSignature(SECRET, new TextEncoder().encode(empty)));
    expect(res.status).toBe(200);
    expect(accepted).toEqual([]);
  });

  it("rejects signed bodies that are not a webhook payload", async () => {
    const { accepted, post } = setup();
    for (const body of ['{"events":"x"}', "[]", "not json", '{"events":[1]}']) {
      expect((await post(body, computeSignature(SECRET, new TextEncoder().encode(body)))).status).toBe(400);
    }
    expect(accepted).toEqual([]);
  });

  it("reports that LINE is not configured when there is no channel secret", async () => {
    const { accepted, post } = setup(null);
    const res = await post(BODY, computeSignature(SECRET, new TextEncoder().encode(BODY)));
    expect(res.status).toBe(503);
    expect(accepted).toEqual([]);
  });

  it("rejects oversized bodies before verifying", async () => {
    const { post } = setup();
    const big = `{"events":[],"pad":"${"x".repeat(1024 * 1024)}"}`;
    expect((await post(big, computeSignature(SECRET, new TextEncoder().encode(big)))).status).toBe(413);
  });
});
