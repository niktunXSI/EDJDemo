-- Hosted Cursor agents (Agent SDK) that Client Product Insights calls directly.
-- `intake` turns queued requests into GitHub issues; `build` implements approved requests.
create table if not exists agent_connections (
  id text primary key check (id in ('intake', 'build')),
  enabled boolean not null default false,
  url text,
  token text,
  updated_at timestamptz not null default now(),
  updated_by text
);
insert into agent_connections (id) values ('intake'), ('build') on conflict (id) do nothing;

-- Outbox rows addressed to an agent connection carry its id; `destination` is then 'agent'.
alter table webhook_deliveries add column if not exists agent_id text;

-- Requests filed by another system (the client portal's feedback agent) keep that system's reference.
alter table requests add column if not exists source_system text;
alter table requests add column if not exists source_ref text;
create unique index if not exists requests_source_ref_idx on requests (source_system, source_ref) where source_ref is not null;

-- Build lifecycle after a product manager approves a request for implementation.
alter table requests add column if not exists build_status text not null default 'not_started'
  check (build_status in ('not_started', 'approved', 'building', 'in_review', 'merged', 'released', 'failed'));
alter table requests add column if not exists build_summary text;
alter table requests add column if not exists build_pr_url text;
alter table requests add column if not exists build_agent_url text;
alter table requests add column if not exists build_approved_by text;
alter table requests add column if not exists build_approved_at timestamptz;
alter table requests add column if not exists build_updated_at timestamptz;
