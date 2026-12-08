import { approveBuild } from "@/lib/server/build";
import { config } from "@/lib/server/config";
import { baseUrlFrom, json, route } from "@/lib/server/http";
import { requireUiSession } from "@/lib/server/session";

export const POST = route(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const actor = await requireUiSession(request);
  const { id } = await params;
  const outcome = await approveBuild(id, actor, { baseUrl: baseUrlFrom(request, config.appBaseUrl) });
  return json(
    {
      deliveryId: outcome.deliveryId,
      delivery: outcome.delivery
        ? {
            status: outcome.delivery.status,
            attempt: outcome.delivery.attemptNumber,
            statusCode: outcome.delivery.statusCode,
            error: outcome.delivery.error,
          }
        : { status: outcome.polling ? "polling" : "pending" },
    },
    201,
  );
});
