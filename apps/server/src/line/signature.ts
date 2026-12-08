import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * LINE Webhook の署名検証。
 * 受け取ったバイト列そのもの（JSONとして解析・整形する前）を HMAC-SHA256 で計算し、
 * x-line-signature（Base64）と一定時間比較する。
 */
export function computeSignature(channelSecret: string, rawBody: Uint8Array): string {
  return createHmac("sha256", channelSecret).update(rawBody).digest("base64");
}

export function verifySignature(channelSecret: string, rawBody: Uint8Array, signature: string | undefined | null): boolean {
  if (!signature || channelSecret.length === 0) return false;
  const expected = Buffer.from(computeSignature(channelSecret, rawBody), "base64");
  let given: Buffer;
  try {
    given = Buffer.from(signature, "base64");
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}
