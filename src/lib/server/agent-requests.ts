import "server-only";
import { SOURCE_SYSTEM_LABELS } from "@/lib/domain";
import type { AgentCreateRequestInput } from "@/lib/validation";
import { queueRequest } from "./automation";
import { sql } from "./db";
import { ApiError } from "./http";
import { createRequest, type ActorRef } from "./requests";
import { getSettings } from "./settings";

export const FEEDBACK_AGENT_ACTOR: ActorRef = { type: "automation", id: null, name: "Portal feedback agent" };

async function findBySource(system: string, ref: string) {
  const [row] = await sql<{ id: string }>("select id from requests where source_system = $1 and source_ref = $2", [system, ref]);
  return row?.id ?? null;
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "23505";
}

/**
 * Files a request that a client submitted through another system. Idempotent on the source reference,
 * so a retried call returns the request the first call created.
 */
export async function createRequestFromAgent(input: AgentCreateRequestInput, options: { baseUrl: string }) {
  const existing = await findBySource(input.source.system, input.source.ref);
  if (existing) return { id: existing, created: false, autoQueued: false };

  const [client] = await sql<{ id: string; advisor_id: string }>("select id, advisor_id from clients where id = $1", [input.clientId]);
  if (!client) {
    throw new ApiError(422, "validation_failed", "The client does not exist in Client Product Insights.", {
      fields: [{ path: "clientId", message: "Use the client's household ID, for example HH-3113." }],
    });
  }
  const { source, relatedRequestIds, ...fields } = input;
  let id: string;
  try {
    id = await createRequest({ ...fields, clientId: client.id, advisorId: client.advisor_id }, FEEDBACK_AGENT_ACTOR, {
      system: source.system,
      ref: source.ref,
      via: SOURCE_SYSTEM_LABELS[source.system]?.toLowerCase() ?? source.system,
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      const raced = await findBySource(source.system, source.ref);
      if (raced) return { id: raced, created: false, autoQueued: false };
    }
    throw error;
  }

  const related = [...new Set(relatedRequestIds.map((r) => r.toUpperCase()))].filter((r) => r !== id);
  if (related.length) {
    await sql(
      `insert into request_relations (request_id, related_request_id)
       select $1, r.id from requests r where r.id = any($2::text[])
       on conflict do nothing`,
      [id, related],
    );
  }

  const settings = await getSettings();
  if (settings.autoQueue) {
    await queueRequest(id, FEEDBACK_AGENT_ACTOR, { baseUrl: options.baseUrl, reason: "auto" });
  }
  return { id, created: true, autoQueued: settings.autoQueue };
}
