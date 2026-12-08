import { requireAgent } from "@/lib/server/agent-auth";
import { createRequestFromAgent } from "@/lib/server/agent-requests";
import { listItemView } from "@/lib/server/agent-views";
import { releaseExpiredLeases } from "@/lib/server/automation";
import { config } from "@/lib/server/config";
import { baseUrlFrom, json, readJson, route } from "@/lib/server/http";
import { listRequests } from "@/lib/server/requests";
import { agentCreateRequestSchema, parseListQuery } from "@/lib/validation";

export const GET = route(async (request: Request) => {
  await requireAgent(request);
  const filters = parseListQuery(new URL(request.url).searchParams);
  if (filters.automationStatus?.length) await releaseExpiredLeases();
  const result = await listRequests(filters);
  const baseUrl = baseUrlFrom(request, config.appBaseUrl);
  return json({
    data: result.items.map((item) => listItemView(item, baseUrl)),
    pagination: { page: result.page, pageSize: result.pageSize, total: result.total, totalPages: result.totalPages },
  });
});

export const POST = route(async (request: Request) => {
  await requireAgent(request);
  const input = agentCreateRequestSchema.parse(await readJson(request));
  const baseUrl = baseUrlFrom(request, config.appBaseUrl);
  const outcome = await createRequestFromAgent(input, { baseUrl });
  return json(
    {
      data: {
        id: outcome.id,
        created: outcome.created,
        autoQueued: outcome.autoQueued,
        links: { self: `${baseUrl}/api/v1/requests/${outcome.id}`, detailUrl: `${baseUrl}/requests/${outcome.id}` },
      },
    },
    outcome.created ? 201 : 200,
  );
});
