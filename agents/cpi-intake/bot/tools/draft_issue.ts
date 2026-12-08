import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import { z } from "zod";
import { getDetail } from "../lib/cpi.js";
import { EVAL_REQUEST, isEval } from "../lib/fixtures.js";
import { labelsFor, renderDraft } from "../lib/issue.js";

export default defineTool({
  description: prompt`
    Get a starting draft for the GitHub issue: a suggested title, the labels, and a markdown body built only from
    fields that are safe to publish. Rewrite it into the final issue before you publish.
  `,
  inputSchema: z.object({ requestId: z.string().regex(/^CPI-\d+$/i) }),
  effect: "read",
  async execute({ requestId }, ctx) {
    const id = requestId.toUpperCase();
    const detail = isEval(ctx) ? { ...EVAL_REQUEST, request: { ...EVAL_REQUEST.request, id } } : await getDetail(id);
    return { requestId: detail.request.id, suggestedTitle: detail.request.title, labels: labelsFor(detail.request), body: renderDraft(detail) };
  },
});
