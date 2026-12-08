import { listAgentConnections, toPublicConnection, updateAgentConnection } from "@/lib/server/agents";
import { json, readJson, route } from "@/lib/server/http";
import { requireAdmin, requireUiSession } from "@/lib/server/session";
import { agentConnectionSchema } from "@/lib/validation";

export const GET = route(async (request: Request) => {
  await requireUiSession(request);
  return json({ agents: (await listAgentConnections()).map(toPublicConnection) });
});

export const PATCH = route(async (request: Request) => {
  const actor = await requireUiSession(request);
  requireAdmin(actor);
  const { id, ...patch } = agentConnectionSchema.parse(await readJson(request));
  return json(toPublicConnection(await updateAgentConnection(id, patch, actor.name)));
});
