import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import { z } from "zod";
import { LEASE_SECONDS, saveClaim, WORKER_ID } from "../lib/claims.js";
import { apiError, cpi, getDetail } from "../lib/cpi.js";
import { EVAL_REQUEST, EVAL_UNAVAILABLE_ID, isEval } from "../lib/fixtures.js";

export default defineTool({
  description: prompt`
    Claim a queued Client Product Insights request so no other worker processes it, and read its details.
    Call this first for every request. "unavailable" means another worker holds it or it is no longer queued: stop.
  `,
  inputSchema: z.object({ requestId: z.string().regex(/^CPI-\d+$/i, "Request IDs look like CPI-1033.") }),
  effect: "write",
  dryRunResult: ({ requestId }) => ({ status: "unavailable", requestId, reason: "dry_run", message: "Dry run: nothing was claimed." }),
  async execute({ requestId }, ctx) {
    const id = requestId.toUpperCase();
    if (isEval(ctx)) {
      if (id === EVAL_UNAVAILABLE_ID) return { status: "unavailable", requestId: id, reason: "already_claimed: another worker holds it" };
      await saveClaim(ctx.host.kv, id, "clm_eval_fixture", EVAL_REQUEST.request.revision);
      return { status: "claimed", requestId: id, revision: 1, request: { ...EVAL_REQUEST.request, id }, existingReference: null };
    }
    const res = await cpi("POST", `/requests/${encodeURIComponent(id)}/claim`, { workerId: WORKER_ID, leaseSeconds: LEASE_SECONDS });
    if (res.status === 409 || res.status === 404) {
      return { status: "unavailable", requestId: id, reason: apiError(res.data) };
    }
    if (res.status !== 200) throw new Error(`Claim failed (HTTP ${res.status}, ${apiError(res.data)}).`);
    const claim = (res.data as { data: { claimToken: string; job: { revision: number } } }).data;
    await saveClaim(ctx.host.kv, id, claim.claimToken, claim.job.revision);
    const detail = await getDetail(id);
    return {
      status: "claimed",
      requestId: id,
      revision: claim.job.revision,
      request: detail.request,
      existingReference: detail.externalReference,
    };
  },
});
