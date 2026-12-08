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

Required: `CPI_API_KEY`, `CPI_APP_TOKEN` (a Cursor API key that can open the app), and `GITHUB_TOKEN` (issues
read/write). Optional overrides: `CPI_BASE_URL` and `GITHUB_REPO` (defaults in `bot/lib/env.ts`),
`ALLOW_PUBLIC_ISSUES` (`true` to file in a public repository other than the opted-in demo repository), and
`CPI_WEBHOOK_SECRET` (the app's webhook signing secret, for a second signature check on pushed events).

`bot/schedules/check-in.ts` runs every minute: it checks in with Client Product Insights (which then stops using its
webhook for queued requests) and starts one intake turn per newly queued request. Pushed events from a connected URL
and token work too; both paths share one dedupe key.
