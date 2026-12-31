/**
 * Translated draft variants (spec §06 "Edit / create variant", §08 state machine).
 *
 * A variant is a NEW draft linked to its exact source (hash + revision) and
 * translation job. It is never published, sent or scheduled from here; its
 * status starts at MACHINE_DRAFT with review_required=true. Editing the text
 * creates a new revision and resets any approval (spec §06, §08).
 */
import { randomUUID } from 'crypto';
import { ApiError } from '../../../shared/i18nfx/errors';
import { emitEvidence } from '../../../shared/i18nfx/evidence';
import { requirePermission, type Principal } from '../../../shared/i18nfx/permissions';
import { completedResult, sha256 } from './orchestrator';
import { variantStore, MemoryVariantStore, __setTranslationStoresForTests } from './store';

export type VariantStatus = 'MACHINE_DRAFT' | 'HUMAN_EDITED' | 'REVIEW_PENDING' | 'APPROVED' | 'REJECTED' | 'STALE';

export interface TranslationVariant {
  variant_id: string;
  workspace_id: string;
  created_by: string;
  translation_job_id: string;
  source_ref: { type: string; id: string; revision?: string; verified: boolean } | null;
  source_hash: string;
  source_locale: string;
  target_locale: string;
  content_class: string;
  risk_class: string;
  text: string;
  content_hash: string;
  revision: number;
  status: VariantStatus;
  review_required: true;
  qualified_reviewer_required: boolean;
  model_id: string | null;
  model_revision: string | null;
  machine_generated: boolean;
  approval_id: string | null;   // set from the existing review queue decision, never by the creator
  review_item_id: string | null; // review_items.id in the existing Review Queue
  submitted_by: string | null;   // human who sent this revision to review
  created_by_agent: string | null; // agent whose governed tool run produced the draft
  created_at: string;
  updated_at: string;
}

async function load(p: Principal, variantId: string): Promise<TranslationVariant> {
  const v = await variantStore().get(variantId, p.workspaceId).catch(() => {
    throw new ApiError('PROVIDER_UNAVAILABLE', 'Drafts are temporarily unavailable', { retryable: true });
  });
  if (!v) throw new ApiError('NOT_FOUND', 'Variant not found');
  return v;
}

/** Persist a change only if nobody changed the draft since it was read. */
async function save(v: TranslationVariant, expect: { revision: number; status: VariantStatus }): Promise<boolean> {
  return variantStore().update(v, expect).catch(() => {
    throw new ApiError('PROVIDER_UNAVAILABLE', 'Drafts are temporarily unavailable', { retryable: true });
  });
}
const conflict = (v: TranslationVariant) => new ApiError('VERSION_CONFLICT', 'Variant changed; reload and retry', { details: { current_revision: v.revision } });

export async function createVariant(p: Principal, jobId: string, body: Record<string, unknown>, opts: { agentId?: string } = {}): Promise<TranslationVariant> {
  requirePermission(p, 'translation.variant.create');
  const { job, result } = completedResult(p, jobId);

  // The user may edit the machine draft before saving; that is recorded.
  const edited = typeof body.text === 'string' ? body.text.normalize('NFC') : null;
  if (edited !== null && (!edited.trim() || Array.from(edited).length > 10_000)) {
    throw new ApiError('VALIDATION_FAILED', 'Edited text is empty or too long', { fields: { text: 'invalid' } });
  }
  const text = edited ?? result;
  const now = new Date().toISOString();
  const v: TranslationVariant = {
    variant_id: randomUUID(),
    workspace_id: p.workspaceId,
    created_by: p.userId,
    translation_job_id: job.job_id,
    source_ref: job.source_ref,
    source_hash: job.source_hash,
    source_locale: job.source_locale,
    target_locale: job.target_locale,
    content_class: job.content_class,
    risk_class: job.risk_class,
    text,
    content_hash: sha256(text),
    revision: 1,
    status: edited !== null && edited !== result ? 'HUMAN_EDITED' : 'MACHINE_DRAFT',
    review_required: true,
    qualified_reviewer_required: job.risk_class === 'HIGH',
    model_id: job.model_id,
    model_revision: job.model_revision,
    machine_generated: true,
    approval_id: null,
    review_item_id: null,
    submitted_by: null,
    created_by_agent: opts.agentId ?? null,
    created_at: now,
    updated_at: now,
  };
  await variantStore().insert(v, job).catch(() => {
    throw new ApiError('PROVIDER_UNAVAILABLE', 'The draft could not be saved', { retryable: true });
  });
  await emitEvidence({
    event_type: 'variant.created', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
    object_type: 'translation_variant', object_id: v.variant_id,
    metadata: { translation_job_id: job.job_id, source_hash: v.source_hash, content_hash: v.content_hash, target_locale: v.target_locale, status: v.status, risk_class: v.risk_class, model_id: v.model_id, created_by_agent: v.created_by_agent },
  });
  return { ...v };
}

/** Editing a variant creates a new revision and resets review/approval state. */
export async function editVariant(p: Principal, variantId: string, text: unknown, expectedRevision: unknown): Promise<TranslationVariant> {
  requirePermission(p, 'translation.variant.create');
  const v = await load(p, variantId);
  if (expectedRevision !== v.revision) throw conflict(v);
  const expect = { revision: v.revision, status: v.status };
  if (typeof text !== 'string' || !text.trim() || Array.from(text).length > 10_000) throw new ApiError('VALIDATION_FAILED', 'Invalid text', { fields: { text: 'invalid' } });
  v.text = text.normalize('NFC');
  v.content_hash = sha256(v.text);
  v.revision += 1;
  v.status = 'HUMAN_EDITED';
  v.approval_id = null;          // any prior approval no longer covers this content
  v.review_item_id = null;       // a new revision needs a new review
  v.submitted_by = null;
  v.updated_at = new Date().toISOString();
  if (!await save(v, expect)) throw conflict(v);
  return { ...v };
}

// ── Existing approval workflow (Review Queue) integration ───────────────────

export interface ReviewQueuePort {
  create(input: {
    tenant_id: string; workspace_id: string; item_type: 'workflow_output'; source_module: string;
    source_entity_id: string; title: string; content_snapshot: Record<string, unknown>; submitted_by: string;
    risk_level: 'LOW' | 'MEDIUM' | 'HIGH'; risk_category: string;
  }): Promise<{ id: string }>;
  get(id: string, tenantId: string): Promise<{ id: string; status: string; content_snapshot?: Record<string, unknown> } | null>;
  /** user ids that recorded an APPROVED decision on the item (review_decisions.decided_by) */
  approvers(id: string): Promise<string[]>;
  /**
   * The subset of `userIds` qualified to review `targetLocale` content for this
   * workspace. Required for HIGH-risk drafts (spec: qualified reviewer).
   */
  qualifiedReviewers(workspaceId: string, targetLocale: string, userIds: string[]): Promise<string[]>;
}

async function defaultReviewQueue(): Promise<ReviewQueuePort> {
  const svc = await import('../../../services/reviewQueue.service');
  return {
    create: input => svc.createReviewItem(input) as Promise<{ id: string }>,
    get: (id, tenantId) => svc.getReviewItem(id, tenantId) as Promise<any>,
    approvers: async id => {
      const rows = (await svc.listReviewDecisions(id)) as Array<{ decision_type?: string; decided_by?: string }> | null;
      return (rows ?? []).filter(r => r.decision_type === 'APPROVED' && r.decided_by).map(r => String(r.decided_by));
    },
    // The platform has no qualified-reviewer roster yet (owner: Localization).
    // Until one exists, nobody qualifies, so HIGH-risk drafts stay pending.
    qualifiedReviewers: async () => [],
  };
}

/**
 * Send a draft to the existing Review Queue as a `workflow_output` item
 * (source_module 'translation'). The snapshot pins the exact revision and
 * content hash that reviewers see; editing the variant later voids the review.
 */
export async function submitVariantForReview(p: Principal, variantId: string, expectedRevision: unknown, queue?: ReviewQueuePort): Promise<TranslationVariant> {
  requirePermission(p, 'translation.variant.create');
  const v = await load(p, variantId);
  if (expectedRevision !== v.revision) throw conflict(v);
  const expect = { revision: v.revision, status: v.status };
  if (v.status !== 'MACHINE_DRAFT' && v.status !== 'HUMAN_EDITED' && v.status !== 'REJECTED') {
    throw new ApiError('VERSION_CONFLICT', `Variant is ${v.status}`, { details: { status: v.status } });
  }
  const q = queue ?? await defaultReviewQueue();
  let item: { id: string };
  try {
    item = await q.create({
      tenant_id: p.workspaceId, workspace_id: p.workspaceId, item_type: 'workflow_output', source_module: 'translation',
      source_entity_id: v.variant_id,
      title: `Translation draft ${v.source_locale}→${v.target_locale} (rev ${v.revision})`,
      content_snapshot: {
        kind: 'translation_variant', variant_id: v.variant_id, revision: v.revision, content_hash: v.content_hash,
        text: v.text, source_locale: v.source_locale, target_locale: v.target_locale, source_hash: v.source_hash,
        machine_generated: v.machine_generated, model_id: v.model_id, model_revision: v.model_revision,
        content_class: v.content_class, qualified_reviewer_required: v.qualified_reviewer_required,
      },
      submitted_by: p.userId,
      risk_level: v.risk_class === 'HIGH' ? 'HIGH' : 'MEDIUM',
      risk_category: 'machine_translation',
    });
  } catch {
    throw new ApiError('PROVIDER_UNAVAILABLE', 'The review queue is unavailable', { retryable: true });
  }
  v.status = 'REVIEW_PENDING';
  v.review_item_id = item.id;
  v.submitted_by = p.userId;
  v.updated_at = new Date().toISOString();
  // If the draft changed meanwhile, the review item covers a stale snapshot;
  // approval sync ignores it because the content hash no longer matches.
  if (!await save(v, expect)) throw conflict(v);
  await emitEvidence({
    event_type: 'variant.submitted_for_review', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
    object_type: 'translation_variant', object_id: v.variant_id,
    metadata: { review_item_id: item.id, revision: v.revision, content_hash: v.content_hash },
  });
  return { ...v };
}

/**
 * Pull the Review Queue decision onto the variant. An approval only counts if
 * the reviewed snapshot is this exact revision and content hash.
 */
export async function syncVariantReview(p: Principal, variantId: string, queue?: ReviewQueuePort): Promise<TranslationVariant> {
  const v = await load(p, variantId);
  if (!v.review_item_id || v.status !== 'REVIEW_PENDING') return { ...v };
  const expect = { revision: v.revision, status: v.status };
  const q = queue ?? await defaultReviewQueue();
  const item = await q.get(v.review_item_id, p.workspaceId).catch(() => null);
  if (!item) return { ...v };
  const snap = item.content_snapshot ?? {};
  const sameContent = snap.content_hash === v.content_hash && snap.revision === v.revision;
  if (item.status === 'APPROVED' && sameContent) {
    // Separation of duties: the person who created or submitted the draft cannot
    // be its approver. The shared Review Queue does not enforce this, so it is
    // enforced here; if approvers cannot be read, the draft stays pending.
    const approvers = await q.approvers(item.id).catch(() => null);
    let independent = (approvers ?? []).filter(a => a !== v.created_by && a !== v.submitted_by);
    if (independent.length && v.qualified_reviewer_required) {
      const qualified = await q.qualifiedReviewers(v.workspace_id, v.target_locale, independent).catch(() => [] as string[]);
      independent = independent.filter(a => qualified.includes(a));
      if (!independent.length) {
        await emitEvidence({
          event_type: 'variant.approval_needs_qualified_reviewer', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
          object_type: 'translation_variant', object_id: v.variant_id,
          metadata: { review_item_id: item.id, risk_class: v.risk_class, target_locale: v.target_locale },
        });
        return { ...v };
      }
    }
    if (!independent.length) {
      await emitEvidence({
        event_type: 'variant.approval_rejected_self', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
        object_type: 'translation_variant', object_id: v.variant_id,
        metadata: { review_item_id: item.id, approvers_known: approvers !== null },
      });
      return { ...v };
    }
    v.status = 'APPROVED'; v.approval_id = item.id;
  }
  else if (item.status === 'REJECTED') v.status = 'REJECTED';
  else return { ...v };
  v.updated_at = new Date().toISOString();
  // A concurrent sync or edit already moved it on: report the stored state.
  if (!await save(v, expect)) return load(p, variantId);
  await emitEvidence({
    event_type: v.status === 'APPROVED' ? 'variant.approved' : 'variant.rejected', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
    object_type: 'translation_variant', object_id: v.variant_id,
    metadata: { review_item_id: item.id, revision: v.revision, content_hash: v.content_hash },
  });
  return { ...v };
}

export async function listVariants(p: Principal): Promise<TranslationVariant[]> {
  return variantStore().list(p.workspaceId).catch(() => {
    throw new ApiError('PROVIDER_UNAVAILABLE', 'Drafts are temporarily unavailable', { retryable: true });
  });
}

export function __resetVariantsForTests() { __setTranslationStoresForTests({ variants: new MemoryVariantStore() }); }
