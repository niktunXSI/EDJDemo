import { prompt } from "@grok/agent-sdk";
import { defineChannel, hmacSignatureAuth, localDevStrict, POST } from "@grok/agent-sdk/channels";
import { z } from "zod";
import { firstDispatch } from "../lib/dispatch.js";
import { setting } from "../lib/env.js";
import { verifyCpiSignature } from "../lib/signature.js";

const queuedEvent = z.object({
  type: z.literal("feedback.request.queued"),
  data: z.object({ requestId: z.string().regex(/^CPI-\d+$/i), revision: z.number().int().positive() }),
});

/**
 * Client Product Insights posts its signed events here when the agent is connected with a URL and token. Without
 * that, the check-in schedule finds queued requests instead. A queued request starts one intake turn; test events
 * and other types are acknowledged and ignored.
 */
export default defineChannel({
  // Hosting admits a custom route only through a catch policy: the app signs each body with its Agent API keys, and
  // one signature must match CPI_API_KEY.
  auth: [hmacSignatureAuth({ header: "x-cpi-agent-signature", secret: "CPI_API_KEY", prefix: "sha256=", separator: "," }), localDevStrict()],
  routes: [
    POST("/events", {
      description: "Signed Client Product Insights event. feedback.request.queued starts an intake turn.",
      bodySchema: z.unknown(),
      handler: async (request, { body, host, send, waitUntil }) => {
        const secret = setting("CPI_WEBHOOK_SECRET");
        if (secret) {
          const valid = verifyCpiSignature({
            secret,
            rawBody: await request.text(),
            timestamp: request.headers.get("x-cpi-timestamp"),
            signature: request.headers.get("x-cpi-signature"),
          });
          if (!valid) return new Response(null, { status: 401 });
        }
        const event = queuedEvent.safeParse(body);
        if (!event.success) return new Response(null, { status: 202 });
        const { requestId, revision } = event.data.data;
        const id = requestId.toUpperCase();
        if (!(await firstDispatch(host.kv, id, revision))) return new Response(null, { status: 202 });
        waitUntil(
          send(
            prompt`
              Client Product Insights queued ${id} (revision ${revision}) for automation.
              Turn it into a GitHub issue by following your instructions.
            `,
            { continuationToken: `cpi:${id}:r${revision}`, admission: "coalesce", title: `${id} → GitHub issue` },
          ),
        );
        return new Response(null, { status: 202 });
      },
    }),
  ],
  // The every-minute check-in hands newly queued requests to the request's intake conversation.
  receive: async (input, { send }) => {
    const requestId = typeof input.target?.requestId === "string" ? input.target.requestId.toUpperCase() : null;
    const revision = typeof input.target?.revision === "number" ? input.target.revision : null;
    return send(input.message, {
      continuationToken: requestId && revision ? `cpi:${requestId}:r${revision}` : undefined,
      auth: input.auth,
      admission: "coalesce",
      title: requestId ? `${requestId} → GitHub issue` : "Queued request",
    });
  },
});
