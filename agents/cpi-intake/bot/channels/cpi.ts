import { prompt } from "@grok/agent-sdk";
import { defineChannel, POST } from "@grok/agent-sdk/channels";
import { z } from "zod";
import { setting } from "../lib/env.js";
import { verifyCpiSignature } from "../lib/signature.js";

const queuedEvent = z.object({
  type: z.literal("feedback.request.queued"),
  data: z.object({ requestId: z.string().regex(/^CPI-\d+$/i), revision: z.number().int().positive() }),
});

/**
 * Client Product Insights posts its signed events here (the alias token is checked by the hosting platform).
 * A queued request starts one intake turn; test events and other types are acknowledged and ignored.
 */
export default defineChannel({
  routes: [
    POST("/events", {
      description: "Signed Client Product Insights event. feedback.request.queued starts an intake turn.",
      bodySchema: z.unknown(),
      handler: async (request, { body, send, waitUntil }) => {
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
});
