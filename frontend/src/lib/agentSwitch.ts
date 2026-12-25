// Agent Studio on/off switch — shared helpers.
//
// Off is stored as agent status PAUSED. The post-validation chain skips an
// agent that is off and records its step as "Off — …" (see the backend
// validation/agentSwitch.ts), which is what the Workflows pages read here.

/** The six governed validation agents every post passes through, in chain order. */
export const VALIDATION_AGENT_NAMES = [
  "Policy Check Agent",
  "Approval Rules Agent",
  "Platform Compliance Agent",
  "Image Validation Agent",
  "General Content Agent",
  "Evidence / KB Agent",
] as const;

/**
 * On/off state of each validation agent from the Studio agent list, matched
 * the same way as the backend: off only when PAUSED with no ACTIVE duplicate.
 * Agents with no Studio record are omitted (the backend runs them).
 */
export function validationAgentStates(
  agents: { name?: string | null; status?: string | null }[] | null | undefined,
): { name: string; on: boolean }[] {
  const byName = new Map<string, Set<string>>();
  for (const a of agents || []) {
    const key = (a?.name || "").trim().toLowerCase();
    if (!key) continue;
    const set = byName.get(key) || new Set<string>();
    set.add((a?.status || "").toUpperCase());
    byName.set(key, set);
  }
  return VALIDATION_AGENT_NAMES.flatMap((name) => {
    const statuses = byName.get(name.toLowerCase());
    if (!statuses) return [];
    return [{ name, on: !(statuses.has("PAUSED") && !statuses.has("ACTIVE")) }];
  });
}

/** Agent statuses the Studio switch can move between. */
export const SWITCHABLE_STATUSES = ["ACTIVE", "PAUSED"] as const;

/** Roles allowed to turn agents on or off (superadmins always can). */
export const AGENT_TOGGLE_ROLES = ["ADMIN", "WORKSPACE_OWNER"];

export function canToggleAgents(role: string | null | undefined, isSuperadmin: boolean): boolean {
  return isSuperadmin || AGENT_TOGGLE_ROLES.includes((role || "").toUpperCase());
}

/** True when a run-trace step result says the agent was turned off. */
export function isOffResult(result: string | null | undefined): boolean {
  return /^off\b/i.test((result || "").trim());
}

/** True when the run trace shows the Evidence / KB Agent was turned off. */
export function isKbAgentOff(
  agents: { name?: string; result?: string }[] | null | undefined,
): boolean {
  return (agents || []).some(
    (a) => /evidence|\bkb\b|knowledge/i.test(a?.name || "") && isOffResult(a?.result),
  );
}
