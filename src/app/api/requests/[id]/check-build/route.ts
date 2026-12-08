import { requestBuildCheck } from "@/lib/server/build";
import { json, route } from "@/lib/server/http";
import { requireUiSession } from "@/lib/server/session";

export const POST = route(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const actor = await requireUiSession(request);
  const { id } = await params;
  const outcome = await requestBuildCheck(id, actor);
  return json({ deliveryId: outcome.deliveryId, delivery: outcome.delivery ? { status: outcome.delivery.status, error: outcome.delivery.error } : { status: "pending" } }, 201);
});
