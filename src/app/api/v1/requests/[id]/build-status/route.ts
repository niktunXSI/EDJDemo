import { requireAgent } from "@/lib/server/agent-auth";
import { recordBuildStatus } from "@/lib/server/build";
import { json, readJson, route } from "@/lib/server/http";
import { buildStatusSchema } from "@/lib/validation";

export const POST = route(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  await requireAgent(request);
  const { id } = await params;
  const input = buildStatusSchema.parse(await readJson(request));
  return json({ data: await recordBuildStatus(id, input) });
});
