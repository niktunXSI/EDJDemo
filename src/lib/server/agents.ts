import "server-only";
import { createHmac } from "node:crypto";
import { AGENT_IDS, type AgentId } from "@/lib/domain";
import { config } from "./config";
import { sql, type Queryable } from "./db";
import { ApiError } from "./http";
import { maskSecret, registerSecret, sanitizeUrl } from "./redact";
import { getSettings, validateWebhookUrl } from "./settings";

/** Route every agent mounts for Client Product Insights events (`bot/channels/cpi.ts`). */
const CHANNEL_ROUTE = "/channels/cpi/events";
/**
 * Cursor hosting serves a deployment at `/v1/agent-sdk/<applicationId>[/<slug>]` and its channel routes
 * directly under that, without the `/v1` that local and legacy `/engine` hosts put before `/channels`.
 */
const HOSTED_DEPLOYMENT_PATH = /^\/v1\/agent-sdk\/[^/]+(\/[^/]+)?$/;
/** Hosted deployments are served from api.cursor.com only; the api2.cursor.sh backend has no agent routes. */
const HOSTED_ORIGIN = "https://api.cursor.com";
/** Header a local or legacy `/engine` host checks before a custom route runs. */
export const AGENT_TOKEN_HEADER = "x-agent-alias-token";
/**
 * Hosted (architecture v2) deployments admit a custom route only through the channel's own auth policy. The agents'
 * `cpi` channels use `hmacSignatureAuth` on this header with their `CPI_API_KEY` secret, the Agent API key they
 * already call this app with.
 */
export const AGENT_SIGNATURE_HEADER = "x-cpi-agent-signature";
/** An agent that checked in this recently picks up work by itself (it checks in every minute). */
export const AGENT_POLLING_WINDOW_MS = 5 * 60 * 1000;
/** Requests with the same value run in one hosted session, in arrival order. */
export const AGENT_SESSION_KEY_HEADER = "x-bdk-session-key";

const ENV: Record<AgentId, { url: string; token: string }> = {
  intake: { url: "INTAKE_AGENT_URL", token: "INTAKE_AGENT_TOKEN" },
  build: { url: "BUILD_AGENT_URL", token: "BUILD_AGENT_TOKEN" },
};

interface ConnectionRow {
  id: AgentId;
  enabled: boolean;
  url: string | null;
  token: string | null;
  updated_at: Date;
  updated_by: string | null;
  last_seen_at: Date | null;
}

export interface AgentConnection {
  id: AgentId;
  /** True when the connection has a URL and token and is switched on, so events are pushed to the agent. */
  enabled: boolean;
  /** True when the agent checked in recently and fetches its own work. */
  polling: boolean;
  url: string;
  token: string;
  source: "environment" | "database";
  lastSeenAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** The agent receives work one way or the other. */
export const isAgentActive = (c: Pick<AgentConnection, "enabled" | "polling">) => c.enabled || c.polling;

export interface PublicAgentConnection {
  id: AgentId;
  enabled: boolean;
  configured: boolean;
  url: string;
  displayUrl: string | null;
  maskedToken: string | null;
  source: "environment" | "database";
  envNames: { url: string; token: string };
  polling: boolean;
  lastSeenAt: string | null;
  updatedAt: string | null;
  updatedBy: string | null;
}

function fromEnv(id: AgentId) {
  const url = process.env[ENV[id].url]?.trim().replace(/\/+$/, "") ?? "";
  const token = process.env[ENV[id].token]?.trim() ?? "";
  return url && token ? { url, token } : null;
}

export async function getAgentConnection(id: AgentId, q: Queryable = { query: sql }): Promise<AgentConnection> {
  const env = fromEnv(id);
  const [row] = await q.query<ConnectionRow>("select * from agent_connections where id = $1", [id]);
  const lastSeen = row?.last_seen_at ? new Date(row.last_seen_at) : null;
  const seen = {
    polling: lastSeen !== null && Date.now() - lastSeen.getTime() < AGENT_POLLING_WINDOW_MS,
    lastSeenAt: lastSeen?.toISOString() ?? null,
  };
  if (env) {
    registerSecret(env.token);
    return {
      id,
      enabled: true,
      ...seen,
      url: env.url,
      token: env.token,
      source: "environment",
      updatedAt: row ? new Date(row.updated_at).toISOString() : null,
      updatedBy: row?.updated_by ?? null,
    };
  }
  const url = row?.url?.replace(/\/+$/, "") ?? "";
  const token = row?.token ?? "";
  registerSecret(token);
  return {
    id,
    enabled: Boolean(row?.enabled && url && token),
    ...seen,
    url,
    token,
    source: "database",
    updatedAt: row ? new Date(row.updated_at).toISOString() : null,
    updatedBy: row?.updated_by ?? null,
  };
}

export async function listAgentConnections(): Promise<AgentConnection[]> {
  return Promise.all(AGENT_IDS.map((id) => getAgentConnection(id)));
}

export function toPublicConnection(c: AgentConnection): PublicAgentConnection {
  return {
    id: c.id,
    enabled: c.enabled,
    configured: Boolean(c.url && c.token),
    url: c.source === "environment" ? "" : c.url,
    displayUrl: c.url ? sanitizeUrl(c.url) : null,
    maskedToken: maskSecret(c.token),
    source: c.source,
    envNames: ENV[c.id],
    polling: c.polling,
    lastSeenAt: c.lastSeenAt,
    updatedAt: c.updatedAt,
    updatedBy: c.updatedBy,
  };
}

/** Full URL of the agent's Client Product Insights events route. */
export function isHostedAgent(connection: Pick<AgentConnection, "url">) {
  return HOSTED_DEPLOYMENT_PATH.test(new URL(connection.url).pathname.replace(/\/+$/, ""));
}

export function agentEventsUrl(connection: Pick<AgentConnection, "url">) {
  const url = new URL(connection.url);
  const path = url.pathname.replace(/\/+$/, "");
  if (isHostedAgent(connection)) {
    const origin = url.hostname === "api2.cursor.sh" ? HOSTED_ORIGIN : url.origin;
    return `${origin}${path}${CHANNEL_ROUTE}`;
  }
  return `${connection.url}/v1${CHANNEL_ROUTE}`;
}

/**
 * `sha256=<hex HMAC-SHA256 of the body>` under every Agent API key this app accepts, comma-separated, so the agent
 * verifies with whichever key it holds. Empty when no key exists yet.
 */
export async function agentSignature(rawBody: string) {
  const keys = config.envApiKeys.length ? config.envApiKeys : [(await getSettings()).storedApiKey ?? ""].filter(Boolean);
  return keys.map((key) => `sha256=${createHmac("sha256", key).update(rawBody).digest("hex")}`).join(",");
}

export interface AgentConnectionPatch {
  enabled?: boolean;
  url?: string;
  token?: string;
}

export async function updateAgentConnection(id: AgentId, patch: AgentConnectionPatch, actor: string) {
  const current = await getAgentConnection(id);
  if (current.source === "environment") {
    throw new ApiError(
      409,
      "managed_by_environment",
      `The ${id} agent connection is set by ${ENV[id].url} and ${ENV[id].token} and cannot be changed here.`,
    );
  }
  if (patch.url) await validateWebhookUrl(patch.url);
  const nextUrl = patch.url !== undefined ? patch.url.trim().replace(/\/+$/, "") : current.url;
  const nextToken = patch.token !== undefined ? patch.token.trim() : current.token;
  if ((patch.enabled ?? current.enabled) && (!nextUrl || !nextToken)) {
    throw new ApiError(422, "agent_connection_incomplete", "Enter the agent's URL and access token before turning the connection on.");
  }
  await sql(
    `update agent_connections set
       enabled = coalesce($2, enabled),
       url = case when $3::boolean then nullif($4, '') else url end,
       token = case when $5::boolean then nullif($6, '') else token end,
       updated_at = now(), updated_by = $7
     where id = $1`,
    [id, patch.enabled ?? null, patch.url !== undefined, nextUrl, patch.token !== undefined, nextToken, actor],
  );
  return getAgentConnection(id);
}

/** An agent checks in on its schedule. Recent check-ins make Client Product Insights leave the work to it. */
export async function recordHeartbeat(id: AgentId) {
  await sql("update agent_connections set last_seen_at = now() where id = $1", [id]);
  return getAgentConnection(id);
}
