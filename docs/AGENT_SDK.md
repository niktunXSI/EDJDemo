# Cursor agents (Agent SDK)

Three hosted Agent SDK agents replace the two dashboard automations. The apps call them directly, and the
agents report back through each app's API.

| Agent | Lives in | Started by | What it does |
| --- | --- | --- | --- |
| `cpi-intake` | `agents/cpi-intake` (this repository) | **Queue for automation** in Client Product Insights | Claims the request, writes a privacy-safe GitHub issue, confirms it exists, links it back |
| `portal-builder` | `agents/portal-builder` (EDJ-Application) | **Approve for build** in Client Product Insights | Launches one Cursor Cloud Agent per approval to implement the issue with `automation/IMPLEMENT.md`, then reports the outcome |
| `portal-feedback` | `agents/portal-feedback` (EDJ-Application) | **Share idea** on the portal's Ideas page | Files the idea as a request in Client Product Insights, or closes service requests with a pointer to the branch |

## How the loop runs

1. A client shares an idea in Online Access. The portal posts it to `portal-feedback`, which files a request in
   Client Product Insights (`POST /api/v1/requests`, routed to the client's advisor) and tells the portal, so the
   client sees "Shared with our product team".
2. Someone queues the request (or auto-queue does). Client Product Insights sends the signed
   `feedback.request.queued` event to `cpi-intake` through its outbox, with retries and the delivery log. The
   agent files the GitHub issue and links it.
3. A product manager (a persona whose role is Product Manager or Product Owner) clicks **Approve for build** on
   the request. Client Product Insights records the approval, moves the request to Planned, and sends
   `feedback.request.build_approved` to `portal-builder`.
4. `portal-builder` launches the Cloud Agent and reports **Building**, which moves the request to In Progress. It
   comments on the issue and tells the portal "In development".
5. When the Cloud Agent stops, the agent is woken (or its 10-minute check finds it) and reports **Pull request
   open**, **Merged**, **Released**, or **Build failed**. Released moves the request to Delivered and tells the
   portal the idea is live. If a person has to merge, the 10-minute check reports the merge when it happens.

People still decide three things: what gets built (the approval), what gets merged (CI and Bugbot must be green,
and GitHub's rules apply), and what goes live (the publish confirmation, unless automatic updates are on).

## Deploy

Deploy each agent from a pushed branch with the Cursor Agent SDK deploy tool (or
`npx --yes @grok/agent-sdk@0.7.8 deploy --dir <agent dir>` in your own terminal).

| Slug | Repository | Agent directory |
| --- | --- | --- |
| `cpi-intake` | `github.com/niktunXSI/EDJDemo` | `agents/cpi-intake` |
| `portal-builder` | `github.com/niktunXSI/EDJ-Application` | `agents/portal-builder` |
| `portal-feedback` | `github.com/niktunXSI/EDJ-Application` | `agents/portal-feedback` |

Each deployment has a stable URL and an access token (shown on its page under
[Deployed agents](https://cursor.com/dashboard/deployed-agents); rotate it there if it leaks).

## Secrets

Set these on each deployment's page. Names that start with `CURSOR_` are not allowed, so the Cursor API key that
opens the private apps is `CPI_APP_TOKEN` on every agent.

| Secret | `cpi-intake` | `portal-builder` | `portal-feedback` | Value |
| --- | :-: | :-: | :-: | --- |
| `CPI_BASE_URL` | ✓ | ✓ | ✓ | Client Product Insights' address |
| `CPI_API_KEY` | ✓ | ✓ | ✓ | The Agent API key (Integrations → Credentials, or `AGENT_API_KEYS`) |
| `CPI_APP_TOKEN` | ✓ | ✓ | ✓ | A Cursor API key that can open both private apps |
| `GITHUB_REPO` | ✓ | ✓ | | `niktunXSI/EDJ-Application` |
| `GITHUB_TOKEN` | ✓ | ✓ | | Issues read/write (intake); issue comments and pull request reads (builder) |
| `ALLOW_PUBLIC_ISSUES` | ✓ | | | `true` while the issue repository is public and holds synthetic data |
| `PORTAL_BASE_URL` | | ✓ | ✓ | The portal's address |
| `PORTAL_AGENT_KEY` | | ✓ | ✓ | Any long random value; the same value is the portal's `PORTAL_AGENT_KEY` app secret |
| `CPI_WEBHOOK_SECRET` | optional | optional | | The webhook signing secret, for a second signature check on every event |

Each agent's `hosting.egressDomains` (in `bot/agent.ts`) names the app hosts it calls. If your team restricts
egress, those hosts must also be on the team allowlist.

## Connect the apps

**Client Product Insights:** on **Integrations → Connection → Cursor agents**, an administrator enters each
agent's URL and access token, or the app secrets `INTAKE_AGENT_URL`/`INTAKE_AGENT_TOKEN` and
`BUILD_AGENT_URL`/`BUILD_AGENT_TOKEN` set them. Once the intake agent is connected, queued requests go to it
instead of the outbound webhook.

**Portal:** set the app secrets `FEEDBACK_AGENT_URL`, `FEEDBACK_AGENT_TOKEN`, and `PORTAL_AGENT_KEY`. Ideas shared
before the agent is connected are sent when the Ideas page next loads.

## Switch over from the automations

1. Deploy the three agents and set their secrets.
2. Connect the intake agent in Client Product Insights, queue a test request, and check that its issue appears
   and is linked. Then turn off the issues automation in the Cursor dashboard.
3. Connect the build agent, approve a small request, and watch it reach Building. Then turn off
   **Implement PM Approved Tickets**. The `/implement` comment no longer starts builds.
4. Connect the portal, share an idea, and follow it from the Ideas page to Client Product Insights.

## Troubleshooting

- **Integrations → Delivery log** lists every agent delivery with its HTTP status. A 401 means the access token is
  wrong. A failed delivery can be retried there.
- A request that stays **Approved for build**: check the `portal-builder` deployment's logs. Its sessions are
  titled `CPI-… → build`.
- A request that stays **Building** after the Cloud Agent finished: the `check-builds` schedule hands it to the
  agent within 10 minutes.
- Agents can't run model turns in a Cloud Agent VM (no Cursor credential), so evals and live tests run on a
  deployment or in a local terminal after `agent-sdk login`.
