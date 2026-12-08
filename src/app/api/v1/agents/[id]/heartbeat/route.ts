import { AGENT_IDS, isOneOf } from "@/lib/domain";
import { requireAgent } from "@/lib/server/agent-auth";
import { recordHeartbeat } from "@/lib/server/agents";
import { json, notFound, route } from "@/lib/server/http";

/** Agents that fetch their own work check in here every minute. */
export const POST = route(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  await requireAgent(request);
  const { id } = await params;
  if (!isOneOf(AGENT_IDS, id)) throw notFound(`Agent ${id}`);
  const connection = await recordHeartbeat(id);
  return json({ data: { id, lastSeenAt: connection.lastSeenAt, pushEnabled: connection.enabled } });
});
