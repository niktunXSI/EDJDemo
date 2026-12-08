import "server-only";
import { AGENT_IDS, type AgentId } from "@/lib/domain";
import { sql, type Queryable } from "./db";
import { ApiError } from "./http";
import { maskSecret, registerSecret, sanitizeUrl } from "./redact";
import { validateWebhookUrl } from "./settings";

/** Route every agent mounts for Client Product Insights events (`bot/channels/cpi.ts`). */
export const AGENT_EVENTS_PATH = "/v1/channels/cpi/events";
/** Header the Agent SDK hosting platform checks before a custom route runs. */
export const AGENT_TOKEN_HEADER = "x-agent-alias-token";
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
}

export interface AgentConnection {
  id: AgentId;
  /** True when the connection has a URL and token and is switched on. */
  enabled: boolean;
  url: string;
  token: string;
  source: "environment" | "database";
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface PublicAgentConnection {
  id: AgentId;
  enabled: boolean;
  configured: boolean;
  url: string;
  displayUrl: string | null;
  maskedToken: string | null;
  source: "environment" | "database";
  envNames: { url: string; token: string };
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
  if (env) {
    registerSecret(env.token);
    return {
      id,
      enabled: true,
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
    updatedAt: c.updatedAt,
    updatedBy: c.updatedBy,
  };
}

/** Full URL of the agent's Client Product Insights events route. */
export function agentEventsUrl(connection: Pick<AgentConnection, "url">) {
  return `${connection.url}${AGENT_EVENTS_PATH}`;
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
