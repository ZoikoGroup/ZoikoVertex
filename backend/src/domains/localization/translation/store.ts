/**
 * Persistence for translation drafts (variants) and the character-quota ledger.
 *
 * Selected by I18N_FX_STORE, like the FX store:
 *  - 'memory'   (default): process-local; local development and tests only.
 *  - 'supabase': tables and the reserve function from
 *                db_migrations/93_i18n_fx_foundation.sql. The quota reservation
 *                runs in the database under an advisory lock, so it holds across
 *                backend instances and restarts.
 *
 * Translation *results* that were not saved as drafts stay in memory with a
 * short TTL on purpose (spec §11: temporary results are session-bound; no
 * durable cache of sensitive text). Only drafts a user or a governed agent
 * explicitly saved are persisted.
 */
import { i18nFxStoreKind } from '../../../shared/i18nfx/features';
import type { TranslationJob } from './orchestrator';
import type { TranslationVariant, VariantStatus } from './variants';

export interface VariantStore {
  /** Insert a new draft. The job's metadata (never its text) is recorded with it. */
  insert(v: TranslationVariant, job: TranslationJob): Promise<void>;
  get(variantId: string, workspaceId: string): Promise<TranslationVariant | null>;
  /**
   * Replace a draft only if it still has the expected revision and status.
   * Returns false when someone else changed it first.
   */
  update(v: TranslationVariant, expect: { revision: number; status: VariantStatus }): Promise<boolean>;
  list(workspaceId: string): Promise<TranslationVariant[]>;
}

export type ReserveOutcome = { ok: boolean; used?: number; limit?: number; state?: string; idempotent?: boolean };

export interface QuotaLedger {
  /** Atomic check-and-reserve; idempotent per key. Throws when the ledger is unavailable. */
  reserve(workspaceId: string, key: string, period: string, chars: number, limit: number): Promise<ReserveOutcome>;
  commit(workspaceId: string, key: string, actualChars: number): Promise<void>;
  release(workspaceId: string, key: string): Promise<void>;
  usage(workspaceId: string, period: string): Promise<{ committed: number; reserved: number }>;
}

/** Reservations older than this stop counting (a request that crashed). Mirrors the SQL default. */
export const STALE_RESERVATION_MINUTES = 60;

// ── Memory ──────────────────────────────────────────────────────────────────
export class MemoryVariantStore implements VariantStore {
  private rows = new Map<string, TranslationVariant>();
  async insert(v: TranslationVariant): Promise<void> {
    if (this.rows.has(v.variant_id)) throw new Error('duplicate variant_id');
    this.rows.set(v.variant_id, structuredClone(v));
  }
  async get(id: string, ws: string): Promise<TranslationVariant | null> {
    const v = this.rows.get(id);
    return v && v.workspace_id === ws ? structuredClone(v) : null;
  }
  async update(v: TranslationVariant, expect: { revision: number; status: VariantStatus }): Promise<boolean> {
    const cur = this.rows.get(v.variant_id);
    if (!cur || cur.workspace_id !== v.workspace_id || cur.revision !== expect.revision || cur.status !== expect.status) return false;
    this.rows.set(v.variant_id, structuredClone(v));
    return true;
  }
  async list(ws: string): Promise<TranslationVariant[]> {
    return [...this.rows.values()].filter(v => v.workspace_id === ws).map(v => structuredClone(v))
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  }
}

interface LedgerRow { workspace_id: string; request_key: string; period: string; reserved_chars: number; actual_chars: number | null; state: 'RESERVED' | 'COMMITTED' | 'RELEASED'; updated_at: number }

export class MemoryQuotaLedger implements QuotaLedger {
  private rows = new Map<string, LedgerRow>();
  private k(ws: string, key: string) { return `${ws}\u0000${key}`; }
  private counted(ws: string, period: string): LedgerRow[] {
    const cutoff = Date.now() - STALE_RESERVATION_MINUTES * 60_000;
    return [...this.rows.values()].filter(r => r.workspace_id === ws && r.period === period
      && (r.state === 'COMMITTED' || (r.state === 'RESERVED' && r.updated_at > cutoff)));
  }
  // Synchronous body: atomic with respect to other callers in this process.
  async reserve(ws: string, key: string, period: string, chars: number, limit: number): Promise<ReserveOutcome> {
    const existing = this.rows.get(this.k(ws, key));
    if (existing) return { ok: existing.state !== 'RELEASED', state: existing.state, idempotent: true };
    const used = this.counted(ws, period).reduce((a, r) => a + (r.state === 'COMMITTED' ? (r.actual_chars ?? r.reserved_chars) : r.reserved_chars), 0);
    if (used + chars > limit) return { ok: false, used, limit };
    this.rows.set(this.k(ws, key), { workspace_id: ws, request_key: key, period, reserved_chars: chars, actual_chars: null, state: 'RESERVED', updated_at: Date.now() });
    return { ok: true, used: used + chars, limit };
  }
  async commit(ws: string, key: string, actual: number): Promise<void> {
    const r = this.rows.get(this.k(ws, key));
    if (r && r.state === 'RESERVED') Object.assign(r, { state: 'COMMITTED', actual_chars: actual, updated_at: Date.now() });
  }
  async release(ws: string, key: string): Promise<void> {
    const r = this.rows.get(this.k(ws, key));
    if (r && r.state === 'RESERVED') Object.assign(r, { state: 'RELEASED', updated_at: Date.now() });
  }
  async usage(ws: string, period: string) {
    const rows = this.counted(ws, period);
    return {
      committed: rows.filter(r => r.state === 'COMMITTED').reduce((a, r) => a + (r.actual_chars ?? r.reserved_chars), 0),
      reserved: rows.filter(r => r.state === 'RESERVED').reduce((a, r) => a + r.reserved_chars, 0),
    };
  }
}

// ── Supabase ────────────────────────────────────────────────────────────────
type Db = { from: (t: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };
async function adminDb(): Promise<Db> {
  const { supabaseAdmin } = await import('../../../shared/supabase');
  return supabaseAdmin as unknown as Db;
}
function fail(what: string, error: { code?: string; message?: string } | null | undefined): never {
  throw new Error(`${what} failed: ${error?.code ?? 'unknown'}`);
}

export function variantToRow(v: TranslationVariant) {
  return {
    variant_id: v.variant_id, workspace_id: v.workspace_id, created_by: v.created_by, translation_job_id: v.translation_job_id,
    source_ref_type: v.source_ref?.type ?? null, source_ref_id: v.source_ref?.id ?? null, source_revision: v.source_ref?.revision ?? null,
    source_hash: v.source_hash, source_locale: v.source_locale, target_locale: v.target_locale,
    content_class: v.content_class, risk_class: v.risk_class, body: v.text, content_hash: v.content_hash,
    revision: v.revision, status: v.status, review_required: true, qualified_reviewer_required: v.qualified_reviewer_required,
    machine_generated: v.machine_generated, model_id: v.model_id, model_revision: v.model_revision,
    approval_id: v.approval_id, review_item_id: v.review_item_id, submitted_by: v.submitted_by,
    created_by_agent: v.created_by_agent, created_at: v.created_at, updated_at: v.updated_at,
  };
}

export function rowToVariant(r: ReturnType<typeof variantToRow>): TranslationVariant {
  return {
    variant_id: r.variant_id, workspace_id: r.workspace_id, created_by: r.created_by, translation_job_id: r.translation_job_id,
    // Source references are re-verified by their owning module; a stored one is not "verified" now.
    source_ref: r.source_ref_type && r.source_ref_id ? { type: r.source_ref_type, id: r.source_ref_id, ...(r.source_revision ? { revision: r.source_revision } : {}), verified: false } : null,
    source_hash: r.source_hash, source_locale: r.source_locale, target_locale: r.target_locale,
    content_class: r.content_class, risk_class: r.risk_class, text: r.body, content_hash: r.content_hash,
    revision: r.revision, status: r.status as VariantStatus, review_required: true,
    qualified_reviewer_required: !!r.qualified_reviewer_required, model_id: r.model_id, model_revision: r.model_revision,
    machine_generated: !!r.machine_generated, approval_id: r.approval_id, review_item_id: r.review_item_id ?? null,
    submitted_by: r.submitted_by ?? null, created_by_agent: r.created_by_agent ?? null,
    created_at: new Date(r.created_at).toISOString(), updated_at: new Date(r.updated_at).toISOString(),
  };
}

/** Job metadata row: hashes, locales, model and policy versions. Never source or output text. */
export function jobToRow(j: TranslationJob) {
  return {
    job_id: j.job_id, workspace_id: j.workspace_id, actor_id: j.actor_id, purpose: j.purpose, content_class: j.content_class,
    risk_class: j.risk_class, source_ref_type: j.source_ref?.type ?? null, source_ref_id: j.source_ref?.id ?? null,
    source_revision: j.source_ref?.revision ?? null, source_hash: j.source_hash, source_code_points: j.source_code_points,
    source_locale: j.source_locale, source_locale_mode: j.source_locale_mode, target_locale: j.target_locale,
    status: j.status, model_id: j.model_id, model_revision: j.model_revision,
    routing_policy_version: j.routing_policy_version, protection_version: j.protection_version, protection_mode: j.protection_mode,
    glossary_version: j.glossary_version, output_hash: j.output_hash, error_code: j.error?.code ?? null,
    created_at: j.created_at, completed_at: j.completed_at,
  };
}

const VARIANT_COLUMNS = Object.keys(variantToRow({ source_ref: null } as unknown as TranslationVariant)).join(', ');

export class SupabaseVariantStore implements VariantStore {
  constructor(private db: () => Promise<Db> = adminDb) {}
  async insert(v: TranslationVariant, job: TranslationJob): Promise<void> {
    const db = await this.db();
    const j = await db.from('translation_jobs').upsert(jobToRow(job), { onConflict: 'job_id', ignoreDuplicates: true });
    if (j.error) fail('translation_jobs insert', j.error);
    const r = await db.from('translation_variants').insert(variantToRow(v));
    if (r.error) fail('translation_variants insert', r.error);
  }
  async get(id: string, ws: string): Promise<TranslationVariant | null> {
    const db = await this.db();
    const { data, error } = await db.from('translation_variants').select(VARIANT_COLUMNS).eq('variant_id', id).eq('workspace_id', ws).maybeSingle();
    if (error) fail('translation_variants read', error);
    return data ? rowToVariant(data) : null;
  }
  async update(v: TranslationVariant, expect: { revision: number; status: VariantStatus }): Promise<boolean> {
    const db = await this.db();
    const { variant_id, workspace_id, translation_job_id, source_hash, created_at, ...mutable } = variantToRow(v);
    void translation_job_id; void source_hash; void created_at; // immutable (also enforced by trigger)
    const { data, error } = await db.from('translation_variants').update(mutable)
      .eq('variant_id', variant_id).eq('workspace_id', workspace_id)
      .eq('revision', expect.revision).eq('status', expect.status).select('variant_id');
    if (error) fail('translation_variants update', error);
    return Array.isArray(data) && data.length === 1;
  }
  async list(ws: string): Promise<TranslationVariant[]> {
    const db = await this.db();
    const { data, error } = await db.from('translation_variants').select(VARIANT_COLUMNS).eq('workspace_id', ws)
      .order('updated_at', { ascending: false }).limit(500);
    if (error) fail('translation_variants list', error);
    return (data ?? []).map(rowToVariant);
  }
}

export class SupabaseQuotaLedger implements QuotaLedger {
  constructor(private db: () => Promise<Db> = adminDb) {}
  async reserve(ws: string, key: string, period: string, chars: number, limit: number): Promise<ReserveOutcome> {
    const db = await this.db();
    const { data, error } = await db.rpc('translation_quota_reserve', {
      p_workspace: ws, p_key: key, p_period: period, p_chars: chars, p_limit: limit, p_stale_minutes: STALE_RESERVATION_MINUTES,
    });
    if (error || !data || typeof data.ok !== 'boolean') fail('translation_quota_reserve', error);
    return data as ReserveOutcome;
  }
  private async settle(ws: string, key: string, patch: Record<string, unknown>): Promise<void> {
    const db = await this.db();
    const { error } = await db.from('translation_quota_ledger').update({ ...patch, updated_at: new Date().toISOString() })
      .eq('workspace_id', ws).eq('request_key', key).eq('state', 'RESERVED');
    if (error) fail('translation_quota_ledger settle', error);
  }
  commit(ws: string, key: string, actual: number) { return this.settle(ws, key, { state: 'COMMITTED', actual_chars: actual }); }
  release(ws: string, key: string) { return this.settle(ws, key, { state: 'RELEASED' }); }
  async usage(ws: string, period: string) {
    const db = await this.db();
    const cutoff = Date.now() - STALE_RESERVATION_MINUTES * 60_000;
    const { data, error } = await db.from('translation_quota_ledger').select('state, reserved_chars, actual_chars, updated_at')
      .eq('workspace_id', ws).eq('period', period).in('state', ['RESERVED', 'COMMITTED']);
    if (error) fail('translation_quota_ledger usage', error);
    let committed = 0, reserved = 0;
    for (const r of (data ?? []) as Array<{ state: string; reserved_chars: number; actual_chars: number | null; updated_at: string }>) {
      if (r.state === 'COMMITTED') committed += r.actual_chars ?? r.reserved_chars;
      else if (Date.parse(r.updated_at) > cutoff) reserved += r.reserved_chars;
    }
    return { committed, reserved };
  }
}

// ── Selection ───────────────────────────────────────────────────────────────
let variantSingleton: VariantStore | null = null;
let ledgerSingleton: QuotaLedger | null = null;
export function variantStore(): VariantStore {
  if (!variantSingleton) variantSingleton = i18nFxStoreKind() === 'supabase' ? new SupabaseVariantStore() : new MemoryVariantStore();
  return variantSingleton;
}
export function quotaLedger(): QuotaLedger {
  if (!ledgerSingleton) ledgerSingleton = i18nFxStoreKind() === 'supabase' ? new SupabaseQuotaLedger() : new MemoryQuotaLedger();
  return ledgerSingleton;
}
export function __setTranslationStoresForTests(s: { variants?: VariantStore | null; ledger?: QuotaLedger | null }) {
  if (s.variants !== undefined) variantSingleton = s.variants;
  if (s.ledger !== undefined) ledgerSingleton = s.ledger;
}
