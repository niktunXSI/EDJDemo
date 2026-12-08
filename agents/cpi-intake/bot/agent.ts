import { defineAgent } from "@grok/agent-sdk";

export default defineAgent({
  name: "cpi-intake",
  description: "Turns requests queued in Client Product Insights into privacy-safe GitHub issues and links them back.",
  model: {
    id: "grok-4.7",
    params: [
      { id: "reasoning_effort", value: "high" },
      { id: "fast", value: "true" },
    ],
  },
  // Requests carry client-written text. The agent needs only its own server tools, so the built-in
  // file tools are limited to reading and the local sandbox stays on.
  tools: ["read"],
  local: { sandbox: true },
  hosting: {
    egressDomains: ["client-product-insights-49a5.apps.grok.bot", "api.github.com"],
    secretNames: ["CPI_BASE_URL", "CPI_API_KEY", "CPI_APP_TOKEN", "GITHUB_REPO", "GITHUB_TOKEN", "ALLOW_PUBLIC_ISSUES", "CPI_WEBHOOK_SECRET"],
  },
});
