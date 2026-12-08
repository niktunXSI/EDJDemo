"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Bot, CheckCircle2, CircleSlash, Loader2, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { AGENT_LABELS } from "@/lib/domain";
import { apiFetch, errorMessage } from "@/lib/api-client";
import { formatDateTime } from "@/lib/format";
import type { PublicAgentConnection } from "@/lib/server/agents";

const PURPOSE: Record<PublicAgentConnection["id"], string> = {
  intake: "Receives queued requests, files the GitHub issue, confirms it exists, and links it back here.",
  build: "Receives build approvals and hands the GitHub issue to a Cursor Cloud Agent to implement, test, and open a pull request.",
};

function AgentRow({ agent, canAdmin }: { agent: PublicAgentConnection; canAdmin: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(agent.url);
  const [token, setToken] = useState("");
  const [enabled, setEnabled] = useState(agent.enabled || !agent.configured);
  const [saving, setSaving] = useState(false);
  const managed = agent.source === "environment";

  async function save() {
    setSaving(true);
    try {
      await apiFetch("/api/integrations/agents", {
        method: "PATCH",
        body: { id: agent.id, url, enabled, ...(token ? { token } : {}) },
      });
      toast.success(`${AGENT_LABELS[agent.id]} connection saved`);
      setEditing(false);
      setToken("");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="py-4 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-4">
        <div className="flex gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-[#e1ede6] text-[#1d4a37]">
            <Bot className="size-4" />
          </span>
          <div>
            <p className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
              {AGENT_LABELS[agent.id]}
              {agent.enabled ? (
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1f5c3b]">
                  <CheckCircle2 className="size-3.5" /> Connected
                </span>
              ) : agent.polling ? (
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1f5c3b]">
                  <CheckCircle2 className="size-3.5" /> Active
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[12px] font-medium text-muted-foreground">
                  <CircleSlash className="size-3.5" /> Not connected
                </span>
              )}
            </p>
            <p className="mt-0.5 text-[12.5px] leading-relaxed text-muted-foreground">{PURPOSE[agent.id]}</p>
            {agent.lastSeenAt && (
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                {agent.polling ? "Checks in every minute" : "Not checking in"} · last seen {formatDateTime(agent.lastSeenAt)}
                {agent.polling && !agent.enabled ? ". No URL or token is needed." : ""}
              </p>
            )}
            {agent.displayUrl && (
              <p className="mt-1 break-all font-mono text-[11.5px] text-foreground/80">
                {agent.displayUrl} · token {agent.maskedToken ?? "not set"}
              </p>
            )}
            {managed && (
              <p className="mt-1 text-[11.5px] text-muted-foreground">
                Set by the app secrets {agent.envNames.url} and {agent.envNames.token}.
              </p>
            )}
          </div>
        </div>
        {canAdmin && !managed && !editing && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            <Pencil /> {agent.configured ? "Edit" : "Connect"}
          </Button>
        )}
      </div>

      {editing && (
        <div className="mt-3 space-y-3 rounded-md border border-border bg-[#fbf9f3] p-3">
          <div>
            <Label htmlFor={`${agent.id}-url`} className="text-[12.5px] font-medium">
              Agent URL
            </Label>
            <Input
              id={`${agent.id}-url`}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://… (the deployment's stable URL)"
              className="mt-1 font-mono text-[12.5px]"
            />
          </div>
          <div>
            <Label htmlFor={`${agent.id}-token`} className="text-[12.5px] font-medium">
              Access token
            </Label>
            <Input
              id={`${agent.id}-token`}
              type="password"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder={agent.maskedToken ? `Keep ${agent.maskedToken}` : "Paste the deployment's access token"}
              className="mt-1 font-mono text-[12.5px]"
              autoComplete="off"
            />
            <p className="mt-1 text-[11.5px] text-muted-foreground">Sent as X-Agent-Alias-Token. Stored server-side and never shown again.</p>
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor={`${agent.id}-enabled`} className="text-[12.5px] font-medium">
              Send events to this agent
            </Label>
            <Switch id={`${agent.id}-enabled`} checked={enabled} onCheckedChange={setEnabled} />
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={save} disabled={saving}>
              {saving && <Loader2 className="animate-spin" />} Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

export function AgentConnections({ agents, canAdmin }: { agents: PublicAgentConnection[]; canAdmin: boolean }) {
  return (
    <ul className="divide-y divide-border/70">
      {agents.map((agent) => (
        <AgentRow key={agent.id} agent={agent} canAdmin={canAdmin} />
      ))}
    </ul>
  );
}
