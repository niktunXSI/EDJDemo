import type { HostKvApi } from "@grok/agent-sdk/kv";

export const WORKER_ID = "cursor-intake-agent";
export const LEASE_SECONDS = 900;

type StoredClaim = { token: string; revision: number; exp: number };

const key = (requestId: string) => `claim:${requestId.toUpperCase()}`;

export async function saveClaim(kv: HostKvApi, requestId: string, token: string, revision: number) {
  const value: StoredClaim = { token, revision, exp: Date.now() + LEASE_SECONDS * 1000 };
  await kv.put(key(requestId), value);
}

/** The claim token this agent holds for a request. The model never sees it. */
export async function loadClaim(kv: HostKvApi, requestId: string): Promise<StoredClaim> {
  const value = (await kv.get(key(requestId))) as StoredClaim | undefined;
  if (!value || value.exp < Date.now()) {
    if (value) await kv.delete(key(requestId));
    throw new Error(`No live claim for ${requestId}. Call claim_request first.`);
  }
  return value;
}

export async function dropClaim(kv: HostKvApi, requestId: string) {
  await kv.delete(key(requestId));
}
