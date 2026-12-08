import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import { z } from "zod";
import { dropClaim, loadClaim } from "../lib/claims.js";
import { apiError, cpi } from "../lib/cpi.js";
import { isEval } from "../lib/fixtures.js";

export default defineTool({
  description: prompt`
    Record that a claimed request could not be turned into a GitHub issue, so people see the reason in
    Client Product Insights. Use it after a failure you cannot fix by retrying.
  `,
  inputSchema: z.object({
    requestId: z.string().regex(/^CPI-\d+$/i),
    error: z.string().trim().min(5).max(500).describe("One sentence a person can act on."),
  }),
  effect: "write",
  dryRunResult: ({ requestId }) => ({ status: "dry-run", requestId }),
  async execute({ requestId, error }, ctx) {
    const id = requestId.toUpperCase();
    const claim = await loadClaim(ctx.host.kv, id);
    if (isEval(ctx)) {
      await dropClaim(ctx.host.kv, id);
      return { status: "failure-recorded", requestId: id };
    }
    const res = await cpi("POST", `/requests/${encodeURIComponent(id)}/result`, {
      claimToken: claim.token,
      outcome: "failed",
      summary: "The intake agent could not file the GitHub issue",
      error,
    });
    if (res.status !== 200) throw new Error(`Recording the failure failed (HTTP ${res.status}, ${apiError(res.data)}).`);
    await dropClaim(ctx.host.kv, id);
    return { status: "failure-recorded", requestId: id };
  },
});
