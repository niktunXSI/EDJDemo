import type { HostKvApi } from "@grok/agent-sdk/kv";

const WINDOW_MS = 20 * 60 * 1000;

/**
 * True the first time a request revision is seen within the window, whether it arrived as a pushed event or was
 * found by the check-in. A second turn would only find the claim taken, so this saves the wasted turn.
 */
export async function firstDispatch(kv: HostKvApi, requestId: string, revision: number) {
  const key = `dispatch:${requestId.toUpperCase()}:r${revision}`;
  const prior = (await kv.get(key)) as { exp: number } | undefined;
  if (prior && prior.exp > Date.now()) return false;
  await kv.put(key, { exp: Date.now() + WINDOW_MS });
  return true;
}
