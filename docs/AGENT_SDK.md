# Cursor agents (Agent SDK)

Three hosted Agent SDK agents replace the two dashboard automations.

| Agent | Lives in | Picks up | What it does |
| --- | --- | --- | --- |
| `cpi-intake` | `agents/cpi-intake` (this repository) | Requests queued in Client Product Insights | Claims the request, writes a privacy-safe GitHub issue, confirms it exists, links it back |
| `portal-builder` | `agents/portal-builder` (EDJ-Application) | Requests a product manager approved for build | Launches one Cursor Cloud Agent per approval to implement the issue with `automation/IMPLEMENT.md`, then reports the outcome |
| `portal-feedback` | `agents/portal-feedback` (EDJ-Application) | Ideas shared on the portal's Ideas page | Files the idea as a request in Client Product Insights, or closes service requests with a pointer to the branch |

Each agent checks in every minute and fetches its own work, so neither app needs agent URLs or tokens. When an
agent checks in, Client Product Insights leaves that work to it: queued requests stop going to the old webhook,
and **Approve for build** becomes available. **Integrations → Cursor agents** shows each agent as Active with its
last check-in. (Connecting a URL and access token there pushes events instantly instead; it is optional.)

## How the loop runs

1. A client shares an idea in Online Access. Within a minute `portal-feedback` files a request in Client Product
   Insights (`POST /api/v1/requests`, routed to the client's advisor, tagged Client portal) and tells the portal,
   so the client sees "Shared with our product team".
2. Someone queues the request (or auto-queue does). Within a minute `cpi-intake` claims it, files the GitHub issue,
   reads it back, and links it.
3. A product manager (a persona whose role is Product Manager or Product Owner) clicks **Approve for build**. The
   request moves to Planned.
4. Within a minute `portal-builder` launches the Cloud Agent and reports **Building** (the request moves to In
   Progress). It comments on the issue and tells the portal "In development".
5. When the Cloud Agent stops, the agent is woken (or its 10-minute check finds it) and reports **Pull request
   open**, **Merged**, **Released**, or **Build failed**. Released moves the request to Delivered and tells the
   portal the idea is live. If a person has to merge, the 10-minute check reports the merge when it happens.

People still decide three things: what gets built (the approval), what gets merged (CI and Bugbot must be green,
and GitHub's rules apply), and what goes live (the publish confirmation, unless automatic updates are on).

## Deploy

| Slug | Repository | Agent directory |
| --- | --- | --- |
| `cpi-intake` | `github.com/niktunXSI/EDJDemo` | `agents/cpi-intake` |
| `portal-builder` | `github.com/niktunXSI/EDJ-Application` | `agents/portal-builder` |
| `portal-feedback` | `github.com/niktunXSI/EDJ-Application` | `agents/portal-feedback` |

Deploy from `main` with the Cursor Agent SDK deploy tool, or `npx --yes @grok/agent-sdk@0.7.8 deploy --dir <agent
dir>` in your own terminal. Manage each one under [Deployed agents](https://cursor.com/dashboard/deployed-agents).

## Secrets

Set these on each deployment's page. Names that start with `CURSOR_` are not allowed, so the Cursor API key is
`CPI_APP_TOKEN`.

| Secret | `cpi-intake` | `portal-builder` | `portal-feedback` | Value |
| --- | :-: | :-: | :-: | --- |
| `CPI_API_KEY` | ✓ | ✓ | ✓ | The Agent API key: Integrations → Credentials, or the app's `AGENT_API_KEYS` |
| `CPI_APP_TOKEN` | ✓ | ✓ | ✓ | A Cursor API key that can open both private apps (the one the old automation used) |
| `GITHUB_TOKEN` | ✓ | ✓ | | A GitHub token with Issues read/write and Pull requests read on EDJ-Application |

Optional overrides: `CPI_BASE_URL`, `PORTAL_BASE_URL`, and `GITHUB_REPO` (the defaults are in each agent's
`bot/lib/env.ts`), `ALLOW_PUBLIC_ISSUES`, `PORTAL_AGENT_KEY`, and `CPI_WEBHOOK_SECRET`.

## Connect with URLs and tokens (instant, no timers)

Pushed events don't depend on the agents' scheduled check-ins. Copy each deployment's stable URL and access token
from its page under Deployed agents, then set:

- Client Product Insights app secrets: `INTAKE_AGENT_URL`, `INTAKE_AGENT_TOKEN`, `BUILD_AGENT_URL`, `BUILD_AGENT_TOKEN`
  (or enter them under **Integrations → Cursor agents** as an administrator).
- Portal app secrets: `FEEDBACK_AGENT_URL` and `FEEDBACK_AGENT_TOKEN`.

A hosted URL looks like `https://api.cursor.com/v1/agent-sdk/<applicationId>`. Hosting admits these events through
each `cpi` channel's `hmacSignatureAuth` policy, which checks Client Product Insights' signature against the agent's
`CPI_API_KEY` secret, so that secret must be an Agent API key this app accepts. The token is only sent to local
agents.

With the build agent connected this way, the Build panel also shows **Check build status**, which asks the agent to
read its Cloud Agent and report the outcome right away.

## Switch over from the automations

The switch is automatic once the agents check in: the intake agent takes queued requests from the webhook, and
builds start from **Approve for build** instead of a `/implement` comment. Turn off the two dashboard automations
afterwards so nothing else listens.

## Troubleshooting

- An agent shows **Not connected** under Integrations: it has not checked in for 5 minutes. Check its secrets and
  its logs on its deployment page; a missing secret is named in the error.
- A request that stays **Approved for build**: check the `portal-builder` logs. Its sessions are titled
  `CPI-… → build`.
- A request that stays **Building** after the Cloud Agent finished: the `check-builds` schedule hands it to the
  agent within 10 minutes.
- Agents can't run model turns in a Cloud Agent VM (no Cursor credential), so evals and live tests run on a
  deployment or in a local terminal after `agent-sdk login`.
