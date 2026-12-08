-- Agents that check in on a schedule instead of receiving pushed events. A recent check-in means the agent
-- picks up queued requests and build approvals by itself.
alter table agent_connections add column if not exists last_seen_at timestamptz;
