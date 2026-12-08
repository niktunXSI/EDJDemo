import { createHmac, timingSafeEqual } from "node:crypto";

const TOLERANCE_SECONDS = 300;

/**
 * Client Product Insights signs every delivery: `X-CPI-Signature: v1=<hex HMAC-SHA256(secret, "<timestamp>.<raw body>")>`.
 * The hosting platform already checked the alias token; this is a second check when CPI_WEBHOOK_SECRET is set.
 */
export function verifyCpiSignature(options: {
  secret: string;
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  nowMs?: number;
}): boolean {
  const { secret, rawBody, timestamp, signature } = options;
  if (!timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  const now = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (Math.abs(now - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`, "utf8").digest();
  return signature
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1=") && /^[a-f0-9]{64}$/i.test(part.slice(3)))
    .some((part) => {
      const provided = Buffer.from(part.slice(3), "hex");
      return provided.length === expected.length && timingSafeEqual(provided, expected);
    });
}
