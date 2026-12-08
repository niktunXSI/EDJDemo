import { cpiBaseUrl, secret, setting } from "./env.js";

export type Labelled = { code: string; label: string };

export type RequestSnapshot = {
  id: string;
  revision: number;
  title: string;
  type: Labelled;
  productArea: Labelled;
  channel: Labelled;
  priority: Labelled;
  content: {
    originalFeedback: string;
    problemStatement: string;
    requestedOutcome: string;
    currentWorkaround: string;
    businessImpact: string;
    expectedBenefit: string;
  };
  submittedBy: { advisorId: string; name: string; branch: string; region: string };
  owner: { name: string } | null;
  clientContext: {
    segment: string;
    region: string;
    householdName?: string;
    primaryContact?: string;
    city?: string;
  } | null;
  relatedRequests: { id: string; title: string; status: string }[];
};

export type RequestDetail = {
  request: RequestSnapshot;
  externalReference: { key: string; url: string | null; system: string | null; isSample: boolean } | null;
};

export type CpiResult = { status: number; data: unknown };

/** Calls the Client Product Insights Agent API through Cursor's sign-in gate. */
export async function cpi(method: string, path: string, body?: unknown): Promise<CpiResult> {
  const headers: Record<string, string> = { "x-api-key": secret("CPI_API_KEY"), accept: "application/json" };
  const appToken = setting("CPI_APP_TOKEN");
  if (appToken) headers["x-cursor-app-token"] = appToken;
  if (body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${cpiBaseUrl()}/api/v1${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
    signal: AbortSignal.timeout(30_000),
  });
  if (response.status >= 300 && response.status < 400) {
    throw new Error("Client Product Insights redirected to Cursor sign-in. Set CPI_APP_TOKEN to a Cursor API key that can open the app.");
  }
  if (response.status === 204) return { status: 204, data: null };
  const text = await response.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Client Product Insights returned a non-JSON response (HTTP ${response.status}).`);
  }
  const gate = (data as { error?: unknown } | null)?.error;
  if ((response.status === 401 || response.status === 403) && typeof gate === "string") {
    throw new Error(`Cursor's sign-in gate refused the request (HTTP ${response.status}: ${gate}). Check CPI_APP_TOKEN.`);
  }
  return { status: response.status, data };
}

/** `code: message` from an Agent API error body. */
export function apiError(data: unknown): string {
  const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
  return error ? `${error.code ?? "error"}: ${error.message ?? ""}`.trim() : "unexpected response";
}

export async function getDetail(requestId: string): Promise<RequestDetail> {
  const res = await cpi("GET", `/requests/${encodeURIComponent(requestId)}`);
  if (res.status !== 200) throw new Error(`Could not read ${requestId} (HTTP ${res.status}, ${apiError(res.data)}).`);
  return (res.data as { data: RequestDetail }).data;
}
