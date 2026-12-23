"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ArrowRight } from "lucide-react";
import { api } from "@/lib/api";
import { validationAgentStates } from "@/lib/agentSwitch";

/**
 * One-line warning on the Workflows page while any validation agent is turned
 * off in Agent Studio (new runs skip its check). Renders nothing while every
 * agent is running. Re-fetches whenever `refreshToken` changes.
 */
export default function ValidationAgentsStatus({ refreshToken }: { refreshToken: number }) {
  const [agents, setAgents] = useState<{ name: string; status: string }[] | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    api.get("/api/v1/user/context")
      .then((ctx) => { if (!cancelled) setWorkspaceId(ctx?.data?.workspace_id || null); })
      .catch(() => { if (!cancelled) setWorkspaceId(null); });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (workspaceId === undefined) return;
    let cancelled = false;
    const qs = workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : "";
    api.get(`/api/v1/agents${qs}`)
      .then((res) => {
        if (!cancelled && res?.success && Array.isArray(res.data)) setAgents(res.data);
      })
      .catch(() => { /* keep the last known state */ });
    return () => { cancelled = true; };
  }, [workspaceId, refreshToken]);

  const states = useMemo(() => validationAgentStates(agents), [agents]);
  const off = states.filter((s) => !s.on);
  if (off.length === 0) return null;

  const allOff = off.length === states.length;
  const names = off.map((s) => s.name.replace(/ Agent$/, "")).join(", ");

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-warning-border/30 bg-warning-text/10 px-4 py-2.5 text-sm"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-warning-text" aria-hidden />
      <p className="min-w-0 flex-1 text-[var(--text-primary)]">
        {allOff ? (
          <>
            <span className="font-semibold text-warning-text">All validation agents are off.</span>{" "}
            New posts publish without any checks.
          </>
        ) : (
          <>
            <span className="font-semibold text-warning-text">
              {off.length} validation agent{off.length === 1 ? " is" : "s are"} off:
            </span>{" "}
            {names}. Their checks are skipped on new posts.
          </>
        )}
      </p>
      <Link
        href="/agents/studio"
        className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-warning-text hover:underline"
      >
        Manage in Agent Studio
        <ArrowRight className="h-3 w-3" aria-hidden />
      </Link>
    </div>
  );
}
