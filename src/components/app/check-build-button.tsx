"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { apiFetch, errorMessage } from "@/lib/api-client";

export function CheckBuildButton({ requestId }: { requestId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    try {
      const result = await apiFetch<{ delivery: { status: string; error?: string | null } }>(`/api/requests/${requestId}/check-build`, {
        method: "POST",
        body: {},
      });
      if (result.delivery.status === "delivered") {
        toast.success("Asked the build agent for the latest status", { description: "It reports back here within a minute or two." });
      } else {
        toast.warning("The build agent did not answer yet", { description: result.delivery.error ?? "Delivery will be retried automatically." });
      }
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={check} disabled={busy} className="w-full">
      {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check build status
    </Button>
  );
}
