# cpi-intake

Agent SDK project (`@grok/agent-sdk`) that replaces the dashboard automation which turned queued Client
Product Insights requests into GitHub issues. Client Product Insights posts its signed
`feedback.request.queued` event to `POST /v1/channels/cpi/events`; the agent claims the request, writes the
issue, confirms it exists on GitHub, and links it back. The served prompt is `bot/instructions.md`.

## Loop

```bash
npx --yes @grok/agent-sdk@0.7.8 validate --dir .
npx --yes @grok/agent-sdk@0.7.8 info --dir . --json
npx --yes @grok/agent-sdk@0.7.8 eval --dir .   # needs a Cursor credential
npm run check
```

Run the CLI under Node, never Bun.

## Layout

- `bot/channels/cpi.ts` receives Client Product Insights events and starts one turn per queued request.
- `bot/tools/` holds the claim, draft, publish, and failure tools. Side effects, the privacy check, dedupe,
  and the GitHub read-back live there; the model writes the issue text.
- `bot/lib/fixtures.ts` answers eval sessions, so evals never call Client Product Insights or GitHub.

## Secrets (deployment)

`CPI_BASE_URL` (the app's address), `CPI_API_KEY`, `CPI_APP_TOKEN` (a Cursor API key that can open the
app), `GITHUB_REPO` (`owner/name`), `GITHUB_TOKEN`, `ALLOW_PUBLIC_ISSUES` (`true` only for a public demo
repository), and optionally `CPI_WEBHOOK_SECRET` (the app's webhook signing secret, for a second signature
check). `hosting.egressDomains` in `bot/agent.ts` must name the app's host.
