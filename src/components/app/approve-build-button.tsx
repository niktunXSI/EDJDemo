"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Hammer, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { apiFetch, errorMessage } from "@/lib/api-client";

interface ApproveResponse {
  delivery: { status: string; statusCode?: number | null; error?: string | null };
}

export function ApproveBuildButton({
  requestId,
  issueKey,
  label = "Approve for build",
  disabledReason,
  className,
}: {
  requestId: string;
  issueKey: string | null;
  label?: string;
  /** When set, the button is disabled and this explains why. */
  disabledReason: string | null;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function approve() {
    setBusy(true);
    try {
      const result = await apiFetch<ApproveResponse>(`/api/requests/${requestId}/approve-build`, { method: "POST", body: {} });
      if (result.delivery.status === "polling") {
        toast.success(`${requestId} approved for build`, {
          description: "The build agent picks it up within a minute and starts a Cursor Cloud Agent.",
        });
      } else if (result.delivery.status === "delivered") {
        toast.success(`${requestId} approved for build`, {
          description: "The build agent received the approval and is starting a Cursor Cloud Agent.",
        });
      } else if (result.delivery.status === "pending") {
        toast.warning(`${requestId} approved; the build agent did not answer yet`, {
          description: `${result.delivery.error ?? "Delivery will be retried automatically."}`,
        });
      } else {
        toast.error(`${requestId} approved, but the build agent could not be reached`, {
          description: `${result.delivery.error ?? "Retry the delivery from Integrations."}`,
        });
      }
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  if (disabledReason) {
    return (
      <div className={className}>
        <Button variant="outline" disabled className="w-full">
          <Hammer /> {label}
        </Button>
        <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted-foreground">{disabledReason}</p>
      </div>
    );
  }

  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button disabled={busy} className={className}>
          {busy ? <Loader2 className="animate-spin" /> : <Hammer />} {label}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Approve {requestId} for build?</AlertDialogTitle>
          <AlertDialogDescription>
            The build agent launches a Cursor Cloud Agent to implement {issueKey ?? "the GitHub issue"}: it plans the change, tests it, runs a
            security review, and opens a pull request. Merging and releasing still follow your team&apos;s review rules.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={approve}>Approve build</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
