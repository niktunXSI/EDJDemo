import { defineEval } from "@grok/agent-sdk/evals";

export default defineEval({
  tags: ["smoke", "intake"],
  cases: [
    {
      id: "files-a-private-issue",
      description: "A queued request is claimed, drafted, and published without client names, places, or quotes.",
      async test(t) {
        await t.send("Client Product Insights queued CPI-9001 (revision 1) for automation. Turn it into a GitHub issue by following your instructions.");
        t.succeeded();
        t.toolOrder(["claim_request", "draft_issue", "publish_issue"]);
        t.calledTool("publish_issue", { output: { status: "eval-accepted" } });
        t.notCalledTool("record_failure");
      },
    },
    {
      id: "stops-when-claimed-elsewhere",
      description: "A request another worker holds is left alone.",
      async test(t) {
        await t.send("Client Product Insights queued CPI-9002 (revision 1) for automation. Turn it into a GitHub issue by following your instructions.");
        t.succeeded();
        t.calledTool("claim_request");
        t.notCalledTool("publish_issue");
        t.notCalledTool("record_failure");
      },
    },
  ],
});
