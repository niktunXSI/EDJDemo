import { DEMO_ISSUE_REPO, issueRepo, secret, setting } from "./env.js";

export type GitHubResult = { status: number; data: unknown };

export async function github(method: string, path: string, body?: unknown): Promise<GitHubResult> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${secret("GITHUB_TOKEN")}`,
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    "user-agent": "cpi-intake-agent",
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: response.status, data };
}

export const githubMessage = (data: unknown) => (data as { message?: string } | null)?.message ?? "";

export type Issue = { number: number; html_url: string; title: string; state: string; body: string | null; pull_request?: unknown };

/**
 * Public repositories receive issues only when opted in, because issues there are world-readable: the synthetic
 * demo repository is opted in here, and any other public repository needs ALLOW_PUBLIC_ISSUES=true.
 */
export async function assertRepositoryAllowed() {
  const repo = issueRepo();
  const res = await github("GET", `/repos/${repo}`);
  if (res.status !== 200) throw new Error(`Could not read repository ${repo} (HTTP ${res.status}: ${githubMessage(res.data)}).`);
  const isPrivate = (res.data as { private?: boolean }).private === true;
  const optedIn = setting("ALLOW_PUBLIC_ISSUES") === "true" || repo.toLowerCase() === DEMO_ISSUE_REPO.toLowerCase();
  if (!isPrivate && !optedIn) {
    throw new Error(`Refusing to publish to ${repo} because it is public. Set ALLOW_PUBLIC_ISSUES=true only for synthetic demo data.`);
  }
}
