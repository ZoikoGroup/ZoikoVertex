/**
 * Evidence emission for translation / FX actions (spec §08, §14).
 *
 * Records minimal, masked metadata only: ids, hashes, versions, locales,
 * provider/model, decisions. Never raw source text, translations or personal data.
 *
 * In 'memory' store mode events are kept in-process (local development) so a
 * locally enabled flag can never write to a shared audit chain. In 'supabase'
 * mode events go through the platform's hash-chained createAuditEvent().
 */
import { randomUUID } from 'crypto';
import { i18nFxStoreKind } from './features';

export type I18nFxEventType =
  | 'translation.requested'
  | 'translation.completed'
  | 'translation.failed'
  | 'translation.canceled'
  | 'variant.created'
  | 'variant.submitted_for_review'
  | 'variant.approved'
  | 'variant.rejected'
  | 'agent.translation.requested'
  | 'agent.translation.blocked'
  | 'agent.translation.draft_created'
  | 'agent.translation.discarded'
  | 'agent.translation.failed'
  | 'agent.translation.draft_reused'
  | 'agent.fx.blocked'
  | 'agent.fx.converted'
  | 'agent.fx.failed'
  | 'variant.approval_needs_qualified_reviewer'
  | 'variant.approval_rejected_self'
  | 'preference.updated'
  | 'fx.snapshot.accepted'
  | 'fx.snapshot.quarantined'
  | 'fx.conversion.completed'
  | 'fx.normalization.completed';

export interface I18nFxEvent {
  event_id: string;
  event_type: I18nFxEventType;
  occurred_at: string;
  workspace_id: string | null;   // null for shared (non-tenant) rate events
  actor_id: string;              // user id or 'system:<worker>'
  actor_role?: string;
  correlation_id?: string;
  object_type: string;
  object_id: string;
  metadata: Record<string, string | number | boolean | null>;
}

const memoryLog: I18nFxEvent[] = [];
const MEMORY_CAP = 10_000;

export async function emitEvidence(input: Omit<I18nFxEvent, 'event_id' | 'occurred_at'>): Promise<I18nFxEvent> {
  const event: I18nFxEvent = { ...input, event_id: randomUUID(), occurred_at: new Date().toISOString() };

  if (i18nFxStoreKind() === 'memory' || !event.workspace_id) {
    memoryLog.push(event);
    if (memoryLog.length > MEMORY_CAP) memoryLog.splice(0, memoryLog.length - MEMORY_CAP);
    // Platform-scoped events (no workspace: FX snapshot accepted/quarantined)
    // have no tenant audit trail to go to. Outside memory mode they are also
    // written as one structured log line so log shipping retains them; the
    // snapshot batch rows themselves are the durable record. Metadata never
    // carries text or amounts.
    if (i18nFxStoreKind() !== 'memory') console.info('[i18nfx-evidence]', JSON.stringify(event));
    return event;
  }

  // Lazy import keeps the audit service (and its Supabase client) out of the
  // import graph for memory mode and unit tests.
  const { createAuditEvent } = await import('../../services/auditTrail.service');
  const category = event.event_type.startsWith('fx.') ? 'policy_governance' : 'content_lifecycle';
  await createAuditEvent({
    workspace_id: event.workspace_id,
    event_category: category,
    event_type: event.event_type,
    actor: {
      actor_id: event.actor_id,
      actor_type: event.actor_id.startsWith('system:') ? 'system' : 'human_user',
      role_at_event: event.actor_role,
    },
    object: { object_type: event.object_type, object_id: event.object_id },
    change: { new_value: event.metadata },
    idempotency_key: event.event_id,
  });
  return event;
}

export function listMemoryEvidence(filter?: { workspaceId?: string; type?: I18nFxEventType }): I18nFxEvent[] {
  return memoryLog.filter(e =>
    (!filter?.workspaceId || e.workspace_id === filter.workspaceId) &&
    (!filter?.type || e.event_type === filter.type));
}

export function __resetEvidenceForTests() {
  memoryLog.length = 0;
}
