import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as approveRoute } from "@/app/api/requests/[id]/approve-build/route";
import { PATCH as agentsRoute } from "@/app/api/integrations/agents/route";
import { POST as heartbeatRoute } from "@/app/api/v1/agents/[id]/heartbeat/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/v1/requests/route";
import { GET as getRoute } from "@/app/api/v1/requests/[id]/route";
import { POST as buildStatusRoute } from "@/app/api/v1/requests/[id]/build-status/route";
import { agentEventsUrl, getAgentConnection, updateAgentConnection } from "@/lib/server/agents";
import { queueRequest } from "@/lib/server/automation";
import { approveBuild, recordBuildStatus, requestBuildCheck } from "@/lib/server/build";
import { sql } from "@/lib/server/db";
import { getActivity, getRequest } from "@/lib/server/requests";
import { getSettings, updateSettings } from "@/lib/server/settings";
import { verifySignature } from "@/lib/server/webhooks/signing";
import { agentRequest, params, resetDatabase, startReceiver, uiRequest, USER } from "./support/helpers";

const BASE = { baseUrl: "http://localhost:4317" };
const PM = { ...USER, role: "Senior Product Manager" };
const ISSUE = { key: "niktunXSI/EDJ-Application#5", url: "https://github.com/niktunXSI/EDJ-Application/issues/5" };

async function giveIssue(id: string, status = "under_review") {
  await sql(
    `update requests set external_issue_key = $2, external_issue_url = $3, external_issue_system = 'github',
       external_ref_is_sample = false, status = $4, build_status = 'not_started' where id = $1`,
    [id, ISSUE.key, ISSUE.url, status],
  );
}

let receiver: Awaited<ReturnType<typeof startReceiver>> | null = null;

async function connect(id: "intake" | "build", statuses: number[] = [202]) {
  receiver = await startReceiver(statuses);
  const base = receiver.url.replace("/hooks/cpi", `/${id}-agent`);
  await updateAgentConnection(id, { url: base, token: `alias_${id}_token_123456`, enabled: true }, "test");
  return receiver;
}

beforeEach(resetDatabase);
afterEach(async () => {
  await receiver?.close();
  receiver = null;
  delete process.env.INTAKE_AGENT_URL;
  delete process.env.INTAKE_AGENT_TOKEN;
});

describe("agent connections", () => {
  it("start disconnected and prefer environment values over stored ones", async () => {
    expect((await getAgentConnection("intake")).enabled).toBe(false);
    process.env.INTAKE_AGENT_URL = "https://agents.example.com/cpi-intake/";
    process.env.INTAKE_AGENT_TOKEN = "env_alias_token_123456";
    const c = await getAgentConnection("intake");
    expect(c).toMatchObject({ enabled: true, url: "https://agents.example.com/cpi-intake", source: "environment" });
    await expect(updateAgentConnection("intake", { enabled: false }, "test")).rejects.toMatchObject({ code: "managed_by_environment" });
  });

  it("posts to channel routes the way each kind of host serves them", () => {
    const app = "https://api.cursor.com/v1/agent-sdk/9fa21d7b-ac3b-4790-8d53-2cbcaf5ef9e7";
    expect(agentEventsUrl({ url: app })).toBe(`${app}/channels/cpi/events`);
    expect(agentEventsUrl({ url: `${app}/cpi-intake` })).toBe(`${app}/cpi-intake/channels/cpi/events`);
    expect(agentEventsUrl({ url: app.replace("api.cursor.com", "api2.cursor.sh") })).toBe(`${app}/channels/cpi/events`);
    expect(agentEventsUrl({ url: "https://agents.example.com/cpi-intake" })).toBe("https://agents.example.com/cpi-intake/v1/channels/cpi/events");
    expect(agentEventsUrl({ url: "https://api.cursor.com/engine" })).toBe("https://api.cursor.com/engine/v1/channels/cpi/events");
  });

  it("refuses to switch on without a URL and token", async () => {
    await expect(updateAgentConnection("build", { enabled: true }, "test")).rejects.toMatchObject({ code: "agent_connection_incomplete" });
  });

  it("validates the admin route input", async () => {
    const res = await agentsRoute(uiRequest("/api/integrations/agents", { method: "PATCH", body: { id: "nope" } }));
    expect([403, 422]).toContain(res.status);
  });
});

describe("queueing to the intake agent", () => {
  it("sends the signed queued event with the alias token instead of the webhook", async () => {
    const r = await connect("intake");
    const outcome = await queueRequest("CPI-1006", USER, BASE);
    expect(outcome.destination).toBe("agent");
    expect(outcome.delivery?.status).toBe("delivered");
    expect(r.received).toHaveLength(1);
    const { headers, body } = r.received[0];
    expect(headers["x-agent-alias-token"]).toBe("alias_intake_token_123456");
    expect(headers["x-bdk-session-key"]).toBe("intake:CPI-1006");
    expect(headers.authorization).toBeUndefined();
    const apiKey = (await getSettings()).storedApiKey!;
    expect(headers["x-cpi-agent-signature"]).toBe(`sha256=${createHmac("sha256", apiKey).update(body).digest("hex")}`);
    const secret = (await getSettings()).secret;
    const check = verifySignature({
      secret,
      rawBody: body,
      timestamp: String(headers["x-cpi-timestamp"]),
      signature: String(headers["x-cpi-signature"]),
    });
    expect(check.ok).toBe(true);
    const event = JSON.parse(body);
    expect(event.type).toBe("feedback.request.queued");
    expect(event.data.requestId).toBe("CPI-1006");
    const [row] = await sql<{ destination: string; agent_id: string; target_url: string }>(
      "select destination, agent_id, target_url from webhook_deliveries where request_id = 'CPI-1006'",
    );
    expect(row).toMatchObject({ destination: "agent", agent_id: "intake" });
    expect(row.target_url).toMatch(/\/intake-agent\/v1\/channels\/cpi\/events$/);
    const activity = await getActivity("CPI-1006");
    expect(activity.some((e) => e.summary.startsWith("Sent to the intake agent"))).toBe(true);
  });

  it("signs events for a hosted agent with every Agent API key and leaves out the alias token and session key", async () => {
    process.env.AGENT_API_KEYS = "cpi_key_one_123456,cpi_key_two_123456";
    try {
      receiver = await startReceiver([202]);
      const hosted = receiver.url.replace("/hooks/cpi", "/v1/agent-sdk/app-intake");
      await updateAgentConnection("intake", { url: hosted, token: "alias_intake_token_123456", enabled: true }, "test");
      const outcome = await queueRequest("CPI-1006", USER, BASE);
      expect(outcome.delivery?.status).toBe("delivered");
      const { headers, body } = receiver.received[0];
      const sign = (key: string) => `sha256=${createHmac("sha256", key).update(body).digest("hex")}`;
      expect(headers["x-cpi-agent-signature"]).toBe(`${sign("cpi_key_one_123456")},${sign("cpi_key_two_123456")}`);
      expect(headers["x-agent-alias-token"]).toBeUndefined();
      expect(headers["x-bdk-session-key"]).toBeUndefined();
      const [row] = await sql<{ target_url: string }>("select target_url from webhook_deliveries where request_id = 'CPI-1006'");
      expect(row.target_url).toMatch(/\/v1\/agent-sdk\/app-intake\/channels\/cpi\/events$/);
    } finally {
      delete process.env.AGENT_API_KEYS;
    }
  });

  it("still delivers to the agent while the webhook is disabled", async () => {
    await sql("update webhook_config set enabled = false where id = 1");
    const r = await connect("intake");
    const outcome = await queueRequest("CPI-1006", USER, BASE);
    expect(outcome.delivery?.status).toBe("delivered");
    expect(r.received).toHaveLength(1);
  });

  it("schedules a retry when the agent does not answer", async () => {
    await connect("intake", [503, 202]);
    const outcome = await queueRequest("CPI-1006", USER, BASE);
    expect(outcome.delivery?.status).toBe("pending");
  });
});

describe("approving a build", () => {
  it("requires a live GitHub issue", async () => {
    await connect("build");
    await expect(approveBuild("CPI-1006", PM, BASE)).rejects.toMatchObject({ code: "issue_required" });
  });

  it("requires a product manager or product owner", async () => {
    await connect("build");
    await giveIssue("CPI-1006");
    await expect(approveBuild("CPI-1006", { ...USER, role: "Operations Lead" }, BASE)).rejects.toMatchObject({ status: 403 });
  });

  it("requires the build agent connection", async () => {
    await giveIssue("CPI-1006");
    await expect(approveBuild("CPI-1006", PM, BASE)).rejects.toMatchObject({ code: "build_agent_not_connected" });
  });

  it("records the approval, plans the request, and notifies the build agent once", async () => {
    const r = await connect("build");
    await giveIssue("CPI-1006");
    const res = await approveRoute(uiRequest("/api/requests/CPI-1006/approve-build", { body: {} }), params("CPI-1006"));
    expect(res.status).toBe(201);
    expect((await res.json()).delivery.status).toBe("delivered");

    const request = await getRequest("CPI-1006");
    expect(request?.status).toBe("planned");
    expect(request?.build).toMatchObject({ status: "approved", approvedBy: "Jordan Ellis" });
    expect(r.received).toHaveLength(1);
    expect(r.received[0].headers["x-agent-alias-token"]).toBe("alias_build_token_123456");
    expect(r.received[0].headers["x-bdk-session-key"]).toBe("build:CPI-1006");
    const event = JSON.parse(r.received[0].body);
    expect(event.type).toBe("feedback.request.build_approved");
    expect(event.data).toMatchObject({ requestId: "CPI-1006", issue: { key: ISSUE.key, number: 5 }, approvedBy: { name: "Jordan Ellis" } });

    await expect(approveBuild("CPI-1006", PM, BASE)).rejects.toMatchObject({ code: "build_in_progress" });
  });
});

describe("build status reports", () => {
  let apiKey = "";
  beforeEach(async () => {
    apiKey = (await getSettings()).storedApiKey!;
  });

  it("refuses reports for requests that were never approved", async () => {
    await expect(recordBuildStatus("CPI-1006", { status: "building", summary: "Started" })).rejects.toMatchObject({ code: "build_not_approved" });
  });

  it("moves the request through In Progress to Delivered and ignores repeats", async () => {
    await connect("build");
    await giveIssue("CPI-1006");
    await approveBuild("CPI-1006", PM, BASE);

    const started = await buildStatusRoute(
      agentRequest("/api/v1/requests/CPI-1006/build-status", apiKey, {
        body: { status: "building", summary: "Cloud agent started on issue #5.", agentUrl: "https://cursor.com/agents/bc-123" },
      }),
      params("CPI-1006"),
    );
    expect(started.status).toBe(200);
    expect((await getRequest("CPI-1006"))?.status).toBe("in_progress");

    const repeat = await recordBuildStatus("CPI-1006", { status: "building", summary: "Cloud agent started on issue #5." });
    expect(repeat.changed).toBe(false);

    await recordBuildStatus("CPI-1006", {
      status: "in_review",
      summary: "Pull request #9 is ready for review.",
      prUrl: "https://github.com/niktunXSI/EDJ-Application/pull/9",
    });
    await recordBuildStatus("CPI-1006", { status: "released", summary: "Merged and republished." });
    const done = await getRequest("CPI-1006");
    expect(done?.status).toBe("delivered");
    expect(done?.build).toMatchObject({
      status: "released",
      prUrl: "https://github.com/niktunXSI/EDJ-Application/pull/9",
      agentUrl: "https://cursor.com/agents/bc-123",
    });

    const detail = await getRoute(agentRequest("/api/v1/requests/CPI-1006", apiKey), params("CPI-1006"));
    expect((await detail.json()).data.build.status).toBe("released");
  });

  it("rejects unknown statuses and plain-http links", async () => {
    const bad = await buildStatusRoute(
      agentRequest("/api/v1/requests/CPI-1006/build-status", apiKey, { body: { status: "approved", summary: "x", prUrl: "http://x.test" } }),
      params("CPI-1006"),
    );
    expect(bad.status).toBe(422);
  });
});

describe("requests filed by the portal feedback agent", () => {
  let apiKey = "";
  beforeEach(async () => {
    apiKey = (await getSettings()).storedApiKey!;
  });

  const body = {
    title: "Let clients track ideas they submit online",
    requestType: "enhancement",
    productArea: "client_portal",
    priority: "medium",
    clientId: "HH-3113",
    originalFeedback: "I'd love to see what happens after I share an idea with my advisor's team.",
    problemStatement: "Clients cannot see what happened to feedback they submitted.",
    requestedOutcome: "Show each submitted idea with its current status.",
    businessImpact: "Clients call their branch to ask about ideas they shared.",
    relatedRequestIds: ["CPI-1006"],
    source: { system: "client_portal", ref: "IDEA-TEST0001" },
  };

  it("requires the Agent API key", async () => {
    expect((await createRoute(agentRequest("/api/v1/requests", null, { body }))).status).toBe(401);
  });

  it("creates the request under the client's advisor, links related requests, and is idempotent", async () => {
    const first = await createRoute(agentRequest("/api/v1/requests", apiKey, { body }));
    expect(first.status).toBe(201);
    const { data } = await first.json();
    expect(data.created).toBe(true);
    const request = await getRequest(data.id);
    expect(request).toMatchObject({ channel: "client_web", source: { system: "client_portal", ref: "IDEA-TEST0001" } });
    const [client] = await sql<{ advisor_id: string }>("select advisor_id from clients where id = 'HH-3113'");
    expect(request?.advisor.id).toBe(client.advisor_id);
    expect(request?.related.map((r) => r.id)).toContain("CPI-1006");
    const activity = await getActivity(data.id);
    expect(activity.at(-1)?.summary).toMatch(/^Submitted by the client through client portal/);

    const again = await createRoute(agentRequest("/api/v1/requests", apiKey, { body }));
    expect(again.status).toBe(200);
    expect((await again.json()).data).toMatchObject({ id: data.id, created: false });
  });

  it("rejects unknown clients and missing source references", async () => {
    const unknown = await createRoute(agentRequest("/api/v1/requests", apiKey, { body: { ...body, clientId: "HH-0000" } }));
    expect(unknown.status).toBe(422);
    const withoutSource: Partial<typeof body> = { ...body };
    delete withoutSource.source;
    const missing = await createRoute(agentRequest("/api/v1/requests", apiKey, { body: withoutSource }));
    expect(missing.status).toBe(422);
  });
});

describe("agents that check in instead of receiving pushes", () => {
  let apiKey = "";
  beforeEach(async () => {
    apiKey = (await getSettings()).storedApiKey!;
  });

  const checkIn = (id: string, key: string | null = apiKey) =>
    heartbeatRoute(agentRequest(`/api/v1/agents/${id}/heartbeat`, key, { body: {} }), params(id));

  it("require the Agent API key and a known agent", async () => {
    expect((await checkIn("intake", null)).status).toBe(401);
    expect((await checkIn("nope")).status).toBe(404);
  });

  it("leave queued requests to a checked-in intake agent instead of the webhook", async () => {
    const webhook = await startReceiver([202]);
    await updateSettings({ destination: "external", url: webhook.url }, "test");
    expect((await checkIn("intake")).status).toBe(200);
    expect((await getAgentConnection("intake")).polling).toBe(true);

    const outcome = await queueRequest("CPI-1006", USER, BASE);
    expect(outcome).toMatchObject({ destination: "agent_polling", deliveryId: null, webhookEnabled: true });
    expect(webhook.received).toHaveLength(0);
    await webhook.close();
    const activity = await getActivity("CPI-1006");
    expect(activity.some((e) => e.eventType === "automation.awaiting_agent")).toBe(true);
  });

  it("stop counting an agent as active once its check-ins stop", async () => {
    await checkIn("intake");
    await sql("update agent_connections set last_seen_at = now() - interval '10 minutes' where id = 'intake'");
    expect((await getAgentConnection("intake")).polling).toBe(false);
  });

  it("accept build approvals for a checked-in build agent, which finds them by build status", async () => {
    await giveIssue("CPI-1006");
    await checkIn("build");
    const outcome = await approveBuild("CPI-1006", PM, BASE);
    expect(outcome).toMatchObject({ deliveryId: null, polling: true });
    expect((await getRequest("CPI-1006"))?.build.status).toBe("approved");

    const res = await listRoute(agentRequest("/api/v1/requests?buildStatus=approved", apiKey));
    expect(res.status).toBe(200);
    expect((await res.json()).data.map((r: { id: string }) => r.id)).toEqual(["CPI-1006"]);
  });
});

describe("checking a running build on demand", () => {
  it("is refused without a running build and sends a build_check event to a connected build agent", async () => {
    const r = await connect("build", [202, 202]);
    await giveIssue("CPI-1006");
    await expect(requestBuildCheck("CPI-1006", USER)).rejects.toMatchObject({ code: "no_running_build" });
    await approveBuild("CPI-1006", PM, BASE);
    await recordBuildStatus("CPI-1006", { status: "building", summary: "Started." });
    const outcome = await requestBuildCheck("CPI-1006", USER);
    expect(outcome.delivery?.status).toBe("delivered");
    const event = JSON.parse(r.received.at(-1)!.body);
    expect(event).toMatchObject({ type: "feedback.request.build_check", data: { requestId: "CPI-1006" } });
    expect(r.received.at(-1)!.headers["x-bdk-session-key"]).toBe("build:CPI-1006");
  });

  it("checks a failed build only when its Cloud Agent ran", async () => {
    const r = await connect("build", [202, 202]);
    await giveIssue("CPI-1006");
    await approveBuild("CPI-1006", PM, BASE);
    await recordBuildStatus("CPI-1006", { status: "failed", summary: "The Cloud Agent could not start." });
    await expect(requestBuildCheck("CPI-1006", USER)).rejects.toMatchObject({ code: "no_running_build" });

    await recordBuildStatus("CPI-1006", {
      status: "failed",
      summary: "No pull request: creation was queued for approval.",
      agentUrl: "https://cursor.com/agents/bc-123",
    });
    const outcome = await requestBuildCheck("CPI-1006", USER);
    expect(outcome.delivery?.status).toBe("delivered");
    expect(JSON.parse(r.received.at(-1)!.body)).toMatchObject({ type: "feedback.request.build_check" });
  });
});
