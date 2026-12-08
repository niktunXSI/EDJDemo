/** Client Product Insights' host; also listed in `hosting.egressDomains`. */
export const CPI_HOST = "client-product-insights-49a5.apps.grok.bot";
/** The synthetic demo repository that receives issues. Public, and opted in for issues in `assertRepositoryAllowed`. */
export const DEMO_ISSUE_REPO = "niktunXSI/EDJ-Application";

/** Hosted secrets arrive after modules load, so every read happens inside the tool or handler that needs it. */
export function setting(name: string, fallback = ""): string {
  return process.env[name]?.trim() || fallback;
}

export function secret(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is not set. Add it as a secret on this deployment.`);
  return value;
}

export const cpiBaseUrl = () => setting("CPI_BASE_URL", `https://${CPI_HOST}`).replace(/\/+$/, "");
/** `owner/name` of the repository that receives the issues. */
export const issueRepo = () => setting("GITHUB_REPO", DEMO_ISSUE_REPO);
