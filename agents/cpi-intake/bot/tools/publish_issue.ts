import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import { z } from "zod";
import { dropClaim, loadClaim } from "../lib/claims.js";
import { apiError, cpi, getDetail } from "../lib/cpi.js";
import { issueRepo } from "../lib/env.js";
import { EVAL_REQUEST, isEval } from "../lib/fixtures.js";
import { assertRepositoryAllowed, github, githubMessage, type Issue } from "../lib/github.js";
import { ensureLabels, findExistingIssue, footer, labelsFor, privacyProblems, revisionMarker } from "../lib/issue.js";

export default defineTool({
  description: prompt`
    Publish the GitHub issue for a request you claimed, confirm it exists on GitHub, and link it back to
    Client Product Insights. Reuses the issue an earlier run filed for the same request instead of duplicating it.
    Refuses text that contains client, household, or advisor names, locations, verbatim client feedback, or links
    into Client Product Insights; fix the text and call again.
  `,
  inputSchema: z.object({
    requestId: z.string().regex(/^CPI-\d+$/i),
    title: z.string().trim().min(8).max(80).describe("Imperative and specific, without the request ID."),
    body: z.string().trim().min(200).max(20_000).describe("The full issue body in markdown, sections in the required order."),
  }),
  effect: "write",
  dryRunResult: ({ requestId, title }) => ({ status: "dry-run", requestId, title }),
  async execute({ requestId, title, body }, ctx) {
    const id = requestId.toUpperCase();
    const claim = await loadClaim(ctx.host.kv, id);
    const { request } = isEval(ctx) ? { request: { ...EVAL_REQUEST.request, id } } : await getDetail(id);
    const problems = privacyProblems(`${title}\n${body}`, request);
    if (problems.length) return { status: "rejected", requestId: id, problems };
    if (isEval(ctx)) {
      await dropClaim(ctx.host.kv, id);
      return { status: "eval-accepted", requestId: id, title, labels: labelsFor(request) };
    }

    const repo = issueRepo();
    await assertRepositoryAllowed();
    const labels = labelsFor(request);
    await ensureLabels(labels);
    const fullBody = `${body.trim()}\n${footer(request)}`;

    let issue = await findExistingIssue(id);
    let created = false;
    if (issue) {
      const marker = revisionMarker(id, request.revision);
      const comments = await github("GET", `/repos/${repo}/issues/${issue.number}/comments?per_page=100`);
      const posted =
        (issue.body ?? "").includes(marker) ||
        (comments.status === 200 && (comments.data as { body?: string }[]).some((c) => (c.body ?? "").includes(marker)));
      if (!posted) {
        await github("POST", `/repos/${repo}/issues/${issue.number}/comments`, {
          body: `Client Product Insights re-queued ${id} at revision ${request.revision}. Updated details:\n\n${fullBody}`,
        });
      }
    } else {
      const res = await github("POST", `/repos/${repo}/issues`, { title, body: fullBody, labels });
      if (res.status !== 201) throw new Error(`GitHub issue creation failed (HTTP ${res.status}: ${githubMessage(res.data)}).`);
      issue = res.data as Issue;
      created = true;
    }

    const check = await github("GET", `/repos/${repo}/issues/${issue.number}`);
    if (check.status !== 200) {
      throw new Error(`Issue ${repo}#${issue.number} could not be read back (HTTP ${check.status}). It was not linked.`);
    }
    const confirmed = check.data as Issue;
    const issueKey = `${repo}#${confirmed.number}`;

    const ref = await cpi("PUT", `/requests/${encodeURIComponent(id)}/external-reference`, {
      claimToken: claim.token,
      issueKey,
      issueUrl: confirmed.html_url,
      system: "github",
    });
    if (ref.status !== 200) throw new Error(`Issue ${issueKey} exists but linking it failed (HTTP ${ref.status}, ${apiError(ref.data)}).`);
    const result = await cpi("POST", `/requests/${encodeURIComponent(id)}/result`, {
      claimToken: claim.token,
      outcome: "completed",
      summary: `${created ? "Created" : "Updated"} GitHub issue ${issueKey} and confirmed it exists: ${confirmed.title}`,
      externalIssue: { key: issueKey, url: confirmed.html_url, system: "github" },
      details: { labels, created, verified: true, state: confirmed.state },
    });
    if (result.status !== 200) {
      throw new Error(`Issue ${issueKey} exists but recording the result failed (HTTP ${result.status}, ${apiError(result.data)}).`);
    }
    await dropClaim(ctx.host.kv, id);
    return { status: created ? "created" : "updated", requestId: id, issueKey, issueUrl: confirmed.html_url, verified: true };
  },
});
