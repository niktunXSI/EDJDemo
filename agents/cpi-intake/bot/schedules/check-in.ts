import { prompt } from "@grok/agent-sdk";
import { defineSchedule } from "@grok/agent-sdk/schedules";
import cpi from "../channels/cpi.js";
import { apiError, cpi as cpiApi } from "../lib/cpi.js";
import { firstDispatch } from "../lib/dispatch.js";

type Queued = { id: string; revision: number };

/**
 * Every minute: tell Client Product Insights this agent is running (so it stops using the old webhook), then start
 * one intake turn per newly queued request. No model turn runs when nothing is queued.
 */
export default defineSchedule({
  cron: "* * * * *",
  async run({ host, receive, appAuth, waitUntil }) {
    const beat = await cpiApi("POST", "/agents/intake/heartbeat", {});
    if (beat.status !== 200) throw new Error(`Check-in failed (HTTP ${beat.status}, ${apiError(beat.data)}).`);
    const res = await cpiApi("GET", "/requests?automationStatus=queued&sort=submitted&dir=asc&pageSize=10");
    if (res.status !== 200) throw new Error(`Listing queued requests failed (HTTP ${res.status}, ${apiError(res.data)}).`);
    for (const { id, revision } of (res.data as { data: Queued[] }).data) {
      if (!(await firstDispatch(host.kv, id, revision))) continue;
      waitUntil(
        receive(cpi, {
          message: prompt`
            Client Product Insights queued ${id} (revision ${revision}) for automation.
            Turn it into a GitHub issue by following your instructions.
          `,
          auth: appAuth,
          target: { requestId: id, revision },
        }),
      );
    }
  },
});
