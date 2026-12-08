import type { ToolContext } from "@grok/agent-sdk/tools";
import type { RequestDetail } from "./cpi.js";

/** Eval sessions never call Client Product Insights or GitHub; tools answer from these fixtures instead. */
export const isEval = (ctx: Pick<ToolContext, "session">) => ctx.session.purpose === "eval";

/** CPI-9002 stands for a request another worker already holds. */
export const EVAL_UNAVAILABLE_ID = "CPI-9002";

export const EVAL_REQUEST: RequestDetail = {
  request: {
    id: "CPI-9001",
    revision: 1,
    title: "Let me see when a transfer from another firm will arrive",
    type: { code: "enhancement", label: "Enhancement" },
    productArea: { code: "transfers_payments", label: "Transfers & Payments" },
    channel: { code: "client_web", label: "Client web" },
    priority: { code: "high", label: "High" },
    content: {
      originalFeedback:
        "Every time I move money from my old brokerage I have no idea where it is. I end up calling Dana at the Maple Street branch every few days to ask if it arrived yet.",
      problemStatement: "Clients cannot see the progress of an incoming account transfer from another firm.",
      requestedOutcome: "Show each incoming transfer's current step and expected completion date.",
      currentWorkaround: "Clients call their branch for updates.",
      businessImpact: "Branches spend time on status calls during every transfer.",
      expectedBenefit: "Fewer status calls and more confident clients during transfers.",
    },
    submittedBy: { advisorId: "ADV-999", name: "Dana Whitfield", branch: "Maple Street Branch", region: "Midwest" },
    owner: { name: "Jordan Ellis" },
    clientContext: { segment: "Established", region: "Midwest", householdName: "Okafor Household", primaryContact: "Chidi Okafor", city: "Dayton" },
    relatedRequests: [],
  },
  externalReference: null,
};
