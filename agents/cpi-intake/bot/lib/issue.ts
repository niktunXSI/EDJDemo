import type { RequestDetail, RequestSnapshot } from "./cpi.js";
import { cpiBaseUrl, issueRepo } from "./env.js";
import { github, githubMessage, type Issue } from "./github.js";

const LABEL_COLORS: Record<string, string> = {
  "client-request": "1d4a37",
  "priority: critical": "b42318",
  "priority: high": "b54708",
  "priority: medium": "c9a14a",
  "priority: low": "9a9ea3",
};

export const requestMarker = (id: string) => `<!-- cpi-request: ${id} -->`;
export const revisionMarker = (id: string, revision: number) => `<!-- cpi-revision: ${id} r${revision} -->`;

export function labelsFor(request: RequestSnapshot): string[] {
  return ["client-request", `priority: ${request.priority.code}`, `area: ${request.productArea.label}`, `type: ${request.type.code}`];
}

export function footer(request: RequestSnapshot): string {
  return [
    "",
    "---",
    `<sub>Filed by the Client Product Insights intake agent from ${request.id} revision ${request.revision}.</sub>`,
    "",
    requestMarker(request.id),
    revisionMarker(request.id, request.revision),
    "",
  ].join("\n");
}

/** A starting draft built only from fields that are safe to publish; the model rewrites it into the final issue. */
export function renderDraft(detail: RequestDetail): string {
  const r = detail.request;
  const c = r.content;
  const section = (title: string, text: string, empty: string) => `## ${title}\n\n${text.trim() ? text.trim() : `_${empty}_`}\n`;
  return [
    `## Summary\n\n${c.problemStatement.trim() || c.requestedOutcome}\n`,
    section("Problem", c.problemStatement, "Describe the product problem in your own words, without client details."),
    section("Proposed change", c.requestedOutcome, "Not provided"),
    section("Current workaround", c.currentWorkaround, "None recorded"),
    section("Business impact", c.businessImpact, "Not provided"),
    section("Expected benefit", c.expectedBenefit, "Not provided"),
    `## Acceptance criteria\n\n- [ ] The proposed change is available in the ${r.channel.label.toLowerCase()} channel for ${r.productArea.label}.\n- [ ] The current workaround is no longer needed.\n`,
    "## Open questions\n\n- _List anything the request leaves ambiguous._\n",
    [
      "## Context",
      "",
      "| Field | Value |",
      "| --- | --- |",
      `| Request | ${r.id} (revision ${r.revision}) |`,
      `| Product area | ${r.productArea.label} |`,
      `| Channel | ${r.channel.label} |`,
      `| Type | ${r.type.label} |`,
      `| Priority | ${r.priority.label} |`,
      `| Client segment | ${r.clientContext ? r.clientContext.segment : "Advisor-originated"} |`,
      `| Related requests | ${r.relatedRequests.length ? r.relatedRequests.map((x) => x.id).join(", ") : "None"} |`,
      "",
    ].join("\n"),
  ].join("\n");
}

const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Names, places, and verbatim client wording that must not leave Client Product Insights. Returns one line per
 * problem; an empty list means the text is safe to publish.
 */
export function privacyProblems(text: string, request: RequestSnapshot): string[] {
  const haystack = ` ${normalize(text)} `;
  const problems: string[] = [];
  const names: [string, string | undefined][] = [
    ["the submitting advisor's name", request.submittedBy.name],
    ["the request owner's name", request.owner?.name],
    ["the household name", request.clientContext?.householdName],
    ["the client's name", request.clientContext?.primaryContact],
    ["the client's city", request.clientContext?.city],
    ["the advisor's branch", request.submittedBy.branch],
  ];
  for (const [what, value] of names) {
    if (value && normalize(value).length >= 3 && haystack.includes(` ${normalize(value)} `)) problems.push(`Remove ${what} ("${value}").`);
  }
  const words = normalize(request.content.originalFeedback).split(" ").filter(Boolean);
  for (let i = 0; i + 8 <= words.length; i++) {
    if (haystack.includes(` ${words.slice(i, i + 8).join(" ")} `)) {
      problems.push("Do not quote the client's feedback. Describe the product problem in your own words.");
      break;
    }
  }
  if (text.includes(new URL(cpiBaseUrl()).host)) problems.push("Remove links into Client Product Insights.");
  return problems;
}

export async function ensureLabels(names: string[]) {
  const repo = issueRepo();
  for (const name of names) {
    const existing = await github("GET", `/repos/${repo}/labels/${encodeURIComponent(name)}`);
    if (existing.status === 200) continue;
    const color = LABEL_COLORS[name] ?? (name.startsWith("area:") ? "6f8fb3" : name.startsWith("type:") ? "5e9a7a" : "ededed");
    const created = await github("POST", `/repos/${repo}/labels`, { name, color });
    if (created.status !== 201 && created.status !== 422) {
      throw new Error(`Could not create label "${name}" (HTTP ${created.status}: ${githubMessage(created.data)}).`);
    }
  }
}

/** The issue an earlier run filed for this request, found by the hidden marker in its body. */
export async function findExistingIssue(requestId: string): Promise<Issue | null> {
  const repo = issueRepo();
  for (let page = 1; page <= 10; page++) {
    const res = await github("GET", `/repos/${repo}/issues?labels=client-request&state=all&per_page=100&page=${page}`);
    if (res.status !== 200) throw new Error(`Could not list issues in ${repo} (HTTP ${res.status}: ${githubMessage(res.data)}).`);
    const issues = res.data as Issue[];
    const match = issues.find((issue) => !issue.pull_request && (issue.body ?? "").includes(requestMarker(requestId)));
    if (match) return match;
    if (issues.length < 100) return null;
  }
  return null;
}
