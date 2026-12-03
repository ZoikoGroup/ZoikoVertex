/**
 * deletionAudit.ts — Audit Trail entries for user deletions (Media Vault, Drafts).
 *
 * One entry per delete action, written in plain words, e.g.
 *   "Alice deleted 15 images and 2 videos from Media Vault"
 * with every deleted item listed (names in change.previous_value, ids in
 * related_objects) so the history shows exactly what was removed and by whom.
 * Never throws — an audit write must not fail the delete itself.
 */

import { createAuditEvent } from './auditTrail.service';
import { logger } from '../shared/logger';

export interface DeletedItem {
  id: string;
  name: string;
  /** 'image' | 'video' | 'document' | 'draft' ... */
  kind: string;
  ownerId?: string | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "15 images and 2 videos" / "1 image" / "3 drafts" */
export function describeCounts(items: DeletedItem[]): string {
  const counts = new Map<string, number>();
  for (const it of items) counts.set(it.kind, (counts.get(it.kind) || 0) + 1);
  const parts = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([kind, n]) => plural(n, kind));
  if (parts.length <= 1) return parts[0] || 'nothing';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** Normalises a stored media type / mime type to image | video | file. */
export function mediaKind(type?: string | null, mime?: string | null): string {
  const t = `${mime || ''} ${type || ''}`.toLowerCase();
  if (t.includes('video')) return 'video';
  if (t.includes('image')) return 'image';
  return 'file';
}

export async function auditDeletion(params: {
  workspaceId:  string;
  actorId:      string;
  actorName?:   string;
  actorRole?:   string;
  /** Where it was deleted from, e.g. 'Media Vault' or 'Drafts'. */
  location:     string;
  objectType:   string;
  items:        DeletedItem[];
}): Promise<void> {
  const { items } = params;
  if (items.length === 0) return;
  try {
    const who = params.actorName || 'A user';
    const what = describeCounts(items);
    const crossUser = items.some(i => i.ownerId && i.ownerId !== params.actorId);
    const single = items.length === 1;
    const names = items.map(i => i.name);

    await createAuditEvent({
      workspace_id:   params.workspaceId,
      event_category: 'content_lifecycle',
      event_type:     single ? 'content.deleted' : 'content.bulk_deleted',
      event_title:    single
        ? `${params.location}: ${items[0].kind} deleted`
        : `${params.location}: ${plural(items.length, 'item')} deleted`,
      event_summary:  single
        ? `${who} deleted ${items[0].kind} "${items[0].name}" from ${params.location}${crossUser ? ' (uploaded by another user)' : ''}`
        : `${who} deleted ${what} from ${params.location}${crossUser ? ' (including items created by other users)' : ''}`,
      actor: {
        actor_id:       params.actorId,
        actor_type:     'human_user',
        actor_name:     params.actorName,
        role_at_event:  params.actorRole,
      },
      object: {
        object_type: params.objectType,
        object_id:   single ? items[0].id : `bulk:${items.length}:${items[0].id}`,
        object_name: single ? items[0].name : `${plural(items.length, 'item')} (${what})`,
      },
      related_objects: items.map(i => ({ type: params.objectType, id: i.id })),
      risk_level:      crossUser ? 'high' : 'medium',
      status:          'success',
      evidence_state:  'preserved',
      retention_class: 'STANDARD',
      change: {
        field_changed:  'state',
        previous_value: names.length > 200 ? [...names.slice(0, 200), `…and ${names.length - 200} more`] : names,
        new_value:      'deleted',
        change_reason:  `Deleted by ${params.actorRole || 'user'}${crossUser ? ' — includes items created by other users' : ''}`,
      },
    });
  } catch (err) {
    logger.warn({ err: (err as Error)?.message, location: params.location }, '[Audit] Failed to record deletion');
  }
}
