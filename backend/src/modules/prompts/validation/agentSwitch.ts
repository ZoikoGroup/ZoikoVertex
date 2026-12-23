// ─────────────────────────────────────────────────────────────────────────────
// Agent Studio on/off switch for the governed validation agents.
//
// A workspace admin (or owner) can turn any of the six validation agents off
// from Agent Studio. "Off" is stored as status PAUSED on the agent's Studio
// record (public.agents, matched by workspace + name = agent label). An agent
// that is off takes no part in the chain: it runs no check, emits no verdict,
// and the run's trace records it as "Off" so the Workflows page shows exactly
// which checks were skipped.
//
// Only an explicit PAUSED turns an agent off. Every other state (ACTIVE,
// SUSPENDED by the kill switch, RETIRED, no record at all, or a failed lookup)
// keeps the check running — a safety check is never dropped by accident.
// ─────────────────────────────────────────────────────────────────────────────

import type { AgentKey } from './types';
import { AGENT_CATALOG } from './registry';
import { supabaseAdmin } from '../../../shared/supabase';
import { logger } from '../../../shared/logger';

/** The agents.status value that means "turned off in Agent Studio". */
export const AGENT_OFF_STATUS = 'PAUSED';

/** Reason recorded on the finding of an agent that is turned off. */
export const AGENT_OFF_REASON = 'Turned off in Agent Studio; this check did not run.';

function normalizeName(name: string | null | undefined): string {
  return String(name || '').trim().toLowerCase();
}

/**
 * Decide which validation agents are off from a workspace's Studio records.
 * An agent is off only when it has a PAUSED record and no ACTIVE one, so a
 * stray duplicate row can never switch a live check off.
 */
export function resolveDisabledAgentKeys(
  rows: Array<{ name?: string | null; status?: string | null }>,
): Set<AgentKey> {
  const statusesByName = new Map<string, Set<string>>();
  for (const row of rows || []) {
    const key = normalizeName(row?.name);
    if (!key) continue;
    const set = statusesByName.get(key) || new Set<string>();
    set.add(String(row?.status || '').toUpperCase());
    statusesByName.set(key, set);
  }

  const disabled = new Set<AgentKey>();
  for (const entry of AGENT_CATALOG) {
    const statuses = statusesByName.get(normalizeName(entry.name));
    if (statuses && statuses.has(AGENT_OFF_STATUS) && !statuses.has('ACTIVE')) {
      disabled.add(entry.key);
    }
  }
  return disabled;
}

/**
 * Load the set of validation agents turned off for a workspace. Fails open to
 * "all on": a lookup error must never silently disable a safety check.
 */
export async function loadDisabledAgentKeys(workspaceId: string): Promise<Set<AgentKey>> {
  if (!workspaceId) return new Set();
  try {
    const { data, error } = await supabaseAdmin
      .from('agents')
      .select('name, status')
      .eq('workspace_id', workspaceId)
      .in('name', AGENT_CATALOG.map((a) => a.name));
    if (error) {
      logger.warn({ err: error.message, workspaceId }, '[agentSwitch] lookup failed — running every agent');
      return new Set();
    }
    return resolveDisabledAgentKeys(data || []);
  } catch (err) {
    logger.warn({ err, workspaceId }, '[agentSwitch] lookup threw — running every agent');
    return new Set();
  }
}
