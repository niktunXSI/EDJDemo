import "server-only";
import {
  BUILD_LABELS,
  canApproveBuild,
  STATUS_LABELS,
  WEBHOOK_EVENT_TYPES,
  type BuildStatus,
  type RequestStatus,
} from "@/lib/domain";
import type { z } from "zod";
import type { buildStatusSchema } from "@/lib/validation";
import { getAgentConnection, isAgentActive } from "./agents";
import { config } from "./config";
import { withTransaction, type Queryable } from "./db";
import { ApiError, conflict, notFound } from "./http";
import { getRequest, recordActivity, type ActorRef } from "./requests";
import { getSettings } from "./settings";
import { deliverNow, enqueueDelivery } from "./webhooks/dispatcher";
import { buildBuildApprovedEvent, buildBuildCheckEvent, newEventId } from "./webhooks/envelope";

export const BUILD_AGENT_ACTOR: ActorRef = { type: "automation", id: null, name: "Build agent" };

/** Build statuses during which a new approval would start a second build. */
const ACTIVE_BUILD: BuildStatus[] = ["approved", "building", "in_review", "merged"];

interface BuildRow {
  id: string;
  status: RequestStatus;
  build_status: BuildStatus;
  build_summary: string | null;
  build_pr_url: string | null;
  build_agent_url: string | null;
  external_issue_key: string | null;
  external_issue_url: string | null;
  external_issue_system: string | null;
  external_ref_is_sample: boolean;
}

async function lockBuildRow(tx: Queryable, requestId: string) {
  const [row] = await tx.query<BuildRow>(
    `select id, status, build_status, build_summary, build_pr_url, build_agent_url,
            external_issue_key, external_issue_url, external_issue_system, external_ref_is_sample
       from requests where id = $1 for update`,
    [requestId.toUpperCase()],
  );
  if (!row) throw notFound(`Request ${requestId}`);
  return row;
}

async function moveStatus(tx: Queryable, row: BuildRow, to: RequestStatus, actor: ActorRef, why: string) {
  await tx.query("update requests set status = $2 where id = $1", [row.id, to]);
  await recordActivity(tx, row.id, actor, "status.changed", `Status changed from ${STATUS_LABELS[row.status]} to ${STATUS_LABELS[to]} (${why})`, {
    from: row.status,
    to,
    reason: why,
  });
}

export interface BuildApprover extends ActorRef {
  role: string;
}

/**
 * A product manager approves a request whose GitHub issue exists. The approval and the outbox row for the
 * build agent are written in one transaction; the agent is then notified right away and retried with backoff.
 */
export async function approveBuild(requestId: string, actor: BuildApprover, options: { baseUrl: string }) {
  if (!canApproveBuild(actor.role)) {
    throw new ApiError(
      403,
      "approver_required",
      "Only a product manager or product owner can approve a request for build. Switch persona from the account menu.",
    );
  }
  const { deliveryId } = await withTransaction(async (tx) => {
    const row = await lockBuildRow(tx, requestId);
    if (!row.external_issue_url || row.external_ref_is_sample || row.external_issue_system !== "github") {
      throw conflict(
        "issue_required",
        "This request has no GitHub issue yet. Queue it for automation so the intake agent files the issue, then approve the build.",
      );
    }
    if (ACTIVE_BUILD.includes(row.build_status)) {
      throw conflict("build_in_progress", `This request is already ${BUILD_LABELS[row.build_status].toLowerCase()}.`);
    }
    if (row.build_status === "released") {
      throw conflict("already_released", "This request was already released. Submit a new request for further changes.");
    }
    const build = await getAgentConnection("build", tx);
    if (!isAgentActive(build)) {
      throw conflict(
        "build_agent_not_connected",
        "The build agent is not running. Deploy it, or connect it under Integrations, before approving builds.",
      );
    }

    await tx.query(
      `update requests set build_status = 'approved', build_summary = 'Waiting for the build agent to start.',
         build_pr_url = null, build_agent_url = null, build_approved_by = $2, build_approved_at = now(),
         build_updated_at = now(), updated_at = now()
       where id = $1`,
      [row.id, actor.name],
    );
    if (row.status === "new" || row.status === "under_review") await moveStatus(tx, row, "planned", actor, "approved for build");
    await recordActivity(tx, row.id, actor, "build.approved", `Approved for build by ${actor.name} (${actor.role})`, {
      issue: row.external_issue_key,
      issueUrl: row.external_issue_url,
    });
    if (!build.enabled) {
      await recordActivity(tx, row.id, BUILD_AGENT_ACTOR, "build.awaiting_agent", "Waiting for the build agent, which checks for approvals every minute");
      return { deliveryId: null as string | null };
    }

    const request = await getRequest(row.id, tx);
    const eventId = newEventId();
    const id = await enqueueDelivery(tx, {
      eventId,
      eventType: WEBHOOK_EVENT_TYPES.buildApproved,
      requestId: row.id,
      jobId: null,
      payload: buildBuildApprovedEvent({
        request: request!,
        eventId,
        approvedBy: { name: actor.name, role: actor.role },
        baseUrl: options.baseUrl,
        environment: config.demoMode ? "demo" : "production",
      }),
      settings: await getSettings(tx),
      agent: build,
    });
    return { deliveryId: id as string | null };
  });
  const delivery = deliveryId ? await deliverNow(deliveryId).catch(() => null) : null;
  return { deliveryId, delivery, polling: deliveryId === null };
}

export type BuildStatusInput = z.infer<typeof buildStatusSchema>;

/** The build agent reports progress. Business status follows the build: started → In Progress, released → Delivered. */
export async function recordBuildStatus(requestId: string, input: BuildStatusInput) {
  return withTransaction(async (tx) => {
    const row = await lockBuildRow(tx, requestId);
    if (row.build_status === "not_started") {
      throw conflict("build_not_approved", "This request has not been approved for build.");
    }
    if (row.build_status === "released" && input.status !== "released") {
      throw conflict("already_released", "This request was already released.");
    }
    const unchanged =
      row.build_status === input.status &&
      row.build_summary === input.summary &&
      (input.prUrl === undefined || input.prUrl === row.build_pr_url) &&
      (input.agentUrl === undefined || input.agentUrl === row.build_agent_url);
    if (unchanged) return { changed: false, status: row.build_status };

    await tx.query(
      `update requests set build_status = $2, build_summary = $3, build_pr_url = coalesce($4, build_pr_url),
         build_agent_url = coalesce($5, build_agent_url), build_updated_at = now(), updated_at = now()
       where id = $1`,
      [row.id, input.status, input.summary, input.prUrl ?? null, input.agentUrl ?? null],
    );
    await recordActivity(tx, row.id, BUILD_AGENT_ACTOR, `build.${input.status}`, `${BUILD_LABELS[input.status]}: ${input.summary}`, {
      status: input.status,
      prUrl: input.prUrl ?? null,
      agentUrl: input.agentUrl ?? null,
    });
    if (input.status === "building" && ["new", "under_review", "planned"].includes(row.status)) {
      await moveStatus(tx, row, "in_progress", BUILD_AGENT_ACTOR, "build started");
    }
    if (input.status === "released" && row.status !== "delivered" && row.status !== "declined") {
      await moveStatus(tx, row, "delivered", BUILD_AGENT_ACTOR, "released to clients");
    }
    return { changed: true, status: input.status };
  });
}

/**
 * Asks a connected build agent to look at its Cloud Agent now, for when the agent's own wake or scheduled check
 * has not reported the outcome yet.
 */
export async function requestBuildCheck(requestId: string, actor: ActorRef) {
  const { deliveryId } = await withTransaction(async (tx) => {
    const row = await lockBuildRow(tx, requestId);
    // A failed build whose Cloud Agent ran can still gain a pull request, for example one a person released later.
    const checkable = ["building", "in_review"].includes(row.build_status) || (row.build_status === "failed" && row.build_agent_url !== null);
    if (!checkable) {
      throw conflict("no_running_build", "There is no build with a Cloud Agent to check for this request.");
    }
    const build = await getAgentConnection("build", tx);
    if (!build.enabled) {
      throw conflict("build_agent_not_connected", "Connect the build agent with its URL and token to check builds on demand.");
    }
    await recordActivity(tx, row.id, actor, "build.check_requested", `${actor.name} asked the build agent for the latest build status`);
    const eventId = newEventId();
    const id = await enqueueDelivery(tx, {
      eventId,
      eventType: WEBHOOK_EVENT_TYPES.buildCheck,
      requestId: row.id,
      jobId: null,
      payload: buildBuildCheckEvent({ requestId: row.id, eventId, requestedBy: actor.name, environment: config.demoMode ? "demo" : "production" }),
      settings: await getSettings(tx),
      agent: build,
    });
    return { deliveryId: id };
  });
  const delivery = await deliverNow(deliveryId).catch(() => null);
  return { deliveryId, delivery };
}
