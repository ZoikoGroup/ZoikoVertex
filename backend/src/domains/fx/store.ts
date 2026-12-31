/**
 * Persistence for FX snapshots and conversion records.
 *
 * Snapshots are append-only: corrections create a NEW batch that supersedes
 * the old one; rate values are never updated in place. Rate snapshots are
 * shared reference data (no tenant information). Conversion records are
 * tenant-scoped.
 */
import type { FxBatch, ConversionResult } from './types';
import { i18nFxStoreKind } from '../../shared/i18nfx/features';
import Decimal from 'decimal.js';
import { getCurrency } from './currencyCatalog';

export interface ConversionRecord extends ConversionResult {
  workspace_id: string;
  actor_id: string;
  created_at: string;
}

export interface FxStore {
  /**
   * Atomically persist a whole batch (all quotes or nothing). When
   * batch.supersedes_id is set, the referenced current batch is marked
   * SUPERSEDED in the same atomic step (values untouched).
   */
  insertBatch(batch: FxBatch): Promise<void>;
  /** Current (non-superseded) batch for an exact publication date. */
  findCurrentBatch(provider: string, dataset: string, base: string, effectiveDate: string): Promise<FxBatch | null>;
  /** Latest current ACCEPTED batch published on/before `date` (never future data). */
  latestBatchOnOrBefore(provider: string, dataset: string, base: string, date: string): Promise<FxBatch | null>;
  insertConversion(rec: ConversionRecord): Promise<void>;
  /** Newest first. With actorId, only that user's conversions. */
  listConversions(workspaceId: string, limit: number, actorId?: string): Promise<ConversionRecord[]>;
}

export class MemoryFxStore implements FxStore {
  private batches: FxBatch[] = [];
  private conversions: ConversionRecord[] = [];

  async insertBatch(batch: FxBatch): Promise<void> {
    if (this.batches.some(b => b.batch_id === batch.batch_id)) throw new Error('duplicate batch_id');
    let old: FxBatch | undefined;
    if (batch.supersedes_id) {
      old = this.batches.find(x => x.batch_id === batch.supersedes_id);
      if (!old || old.status === 'SUPERSEDED') throw new Error(`batch ${batch.supersedes_id} is not current`);
    }
    // Both mutations happen synchronously → atomic with respect to other callers.
    if (old) { old.status = 'SUPERSEDED'; old.superseded_by = batch.batch_id; }
    this.batches.push(structuredClone(batch));
  }

  async findCurrentBatch(provider: string, dataset: string, base: string, effectiveDate: string): Promise<FxBatch | null> {
    const hit = this.batches.filter(b => b.provider === provider && b.dataset === dataset && b.base === base
      && b.effective_date === effectiveDate && b.status !== 'SUPERSEDED');
    return hit.length ? structuredClone(hit[hit.length - 1]) : null;
  }

  async latestBatchOnOrBefore(provider: string, dataset: string, base: string, date: string): Promise<FxBatch | null> {
    const hits = this.batches
      .filter(b => b.provider === provider && b.dataset === dataset && b.base === base
        && b.status === 'ACCEPTED' && b.effective_date <= date)
      .sort((a, b) => a.effective_date === b.effective_date
        ? a.retrieved_at.localeCompare(b.retrieved_at)
        : a.effective_date.localeCompare(b.effective_date));
    return hits.length ? structuredClone(hits[hits.length - 1]) : null;
  }

  async insertConversion(rec: ConversionRecord): Promise<void> {
    this.conversions.push(structuredClone(rec));
    if (this.conversions.length > 50_000) this.conversions.splice(0, 10_000);
  }

  async listConversions(workspaceId: string, limit: number, actorId?: string): Promise<ConversionRecord[]> {
    return this.conversions.filter(c => c.workspace_id === workspaceId && (!actorId || c.actor_id === actorId)).slice(-limit).reverse()
      .map(c => structuredClone(c));
  }
}

/**
 * Supabase-backed store for db_migrations/93_i18n_fx_foundation.sql.
 * Only used when I18N_FX_STORE=supabase AND that migration is applied.
 */
export class SupabaseFxStore implements FxStore {
  private async db() {
    const { supabaseAdmin } = await import('../../shared/supabase');
    return supabaseAdmin;
  }

  async insertBatch(batch: FxBatch): Promise<void> {
    const db = await this.db();
    // RPC supersedes (if correcting) + inserts batch + quotes in one transaction (see migration 93).
    const { error } = await db.rpc('fx_insert_snapshot_batch', { p_batch: batch });
    if (error) throw new Error(`fx_insert_snapshot_batch failed: ${error.message}`);
  }

  private async hydrate(row: any): Promise<FxBatch> {
    const db = await this.db();
    // NUMERIC arrives from PostgREST as a JSON number (a float): read the exact text form instead.
    const { data, error } = await db.from('fx_snapshots').select(`*, ${EXACT_SNAPSHOT_COLUMNS}`).eq('batch_id', row.batch_id);
    if (error) throw new Error(error.message);
    return {
      ...row,
      quotes: (data ?? []).map((q: any) => ({
        snapshot_id: q.snapshot_id,
        quote: q.quote_currency,
        rate: exactDecimal(q.rate_decimal_text, q.rate_decimal),
        status: q.status,
        quarantine_reason: q.quarantine_reason ?? undefined,
        provider_observation_id: q.provider_observation_id,
        contributing_providers: q.contributing_providers ?? undefined,
      })),
    };
  }

  async findCurrentBatch(provider: string, dataset: string, base: string, effectiveDate: string): Promise<FxBatch | null> {
    const db = await this.db();
    const { data, error } = await db.from('fx_snapshot_batches').select('*')
      .eq('provider', provider).eq('dataset', dataset).eq('base_currency', base).eq('effective_date', effectiveDate)
      .neq('status', 'SUPERSEDED').order('retrieved_at', { ascending: false }).limit(1);
    if (error) throw new Error(error.message);
    return data?.[0] ? this.hydrate(this.mapBatchRow(data[0])) : null;
  }

  async latestBatchOnOrBefore(provider: string, dataset: string, base: string, date: string): Promise<FxBatch | null> {
    const db = await this.db();
    const { data, error } = await db.from('fx_snapshot_batches').select('*')
      .eq('provider', provider).eq('dataset', dataset).eq('base_currency', base).eq('status', 'ACCEPTED')
      .lte('effective_date', date)
      .order('effective_date', { ascending: false }).order('retrieved_at', { ascending: false }).limit(1);
    if (error) throw new Error(error.message);
    return data?.[0] ? this.hydrate(this.mapBatchRow(data[0])) : null;
  }

  private mapBatchRow(r: any): Omit<FxBatch, 'quotes'> {
    return {
      batch_id: r.batch_id, provider: r.provider, dataset: r.dataset, rate_type: r.rate_type,
      base: r.base_currency, effective_date: r.effective_date, retrieved_at: r.retrieved_at,
      status: r.status, supersedes_id: r.supersedes_id, superseded_by: r.superseded_by,
      checksum: r.checksum, catalog_version: r.catalog_version, missing_currencies: r.missing_currencies ?? [],
    };
  }

  async insertConversion(rec: ConversionRecord): Promise<void> {
    const db = await this.db();
    const { error } = await db.from('fx_conversion_records').insert({
      conversion_id: rec.conversion_id, workspace_id: rec.workspace_id, actor_id: rec.actor_id,
      purpose: rec.purpose, amount: rec.amount, from_currency: rec.from, to_currency: rec.to,
      rate_decimal: rec.rate, raw_result: rec.raw, result: rec.result, method: rec.method,
      snapshot_ids: rec.snapshotIds, batch_id: rec.batchId, freshness: rec.freshness,
      policy_version: rec.policyVersion, rounding: rec.rounding, created_at: rec.created_at,
      official_rate_ref: rec.officialRate ?? null,
    });
    if (error) throw new Error(error.message);
  }

  async listConversions(workspaceId: string, limit: number, actorId?: string): Promise<ConversionRecord[]> {
    const db = await this.db();
    let q = db.from('fx_conversion_records').select(`*, ${EXACT_CONVERSION_COLUMNS}`).eq('workspace_id', workspaceId);
    if (actorId) q = q.eq('actor_id', actorId);
    const { data, error } = await q.order('created_at', { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);
    return ((data ?? []) as Array<Record<string, any>>).map(conversionFromRow);
  }
}

/** PostgREST casts: NUMERIC columns as exact text (aliases, so `*` keeps its own keys). */
export const EXACT_SNAPSHOT_COLUMNS = 'rate_decimal_text:rate_decimal::text';
export const EXACT_CONVERSION_COLUMNS = 'amount_text:amount::text, rate_decimal_text:rate_decimal::text, result_text:result::text';

/**
 * The exact decimal string for a NUMERIC column: the `::text` form, else the
 * column itself if it is already a string. A JS number is refused: once JSON
 * has parsed a NUMERIC into a float, precision loss cannot be detected
 * (1.069800000000000001 reads back as 1.0698), so no money value may pass
 * through one.
 */
export function exactDecimal(text: unknown, raw: unknown, dp?: number): string {
  let v: string;
  if (typeof text === 'string' && text !== '') v = text;
  else if (typeof raw === 'string' && raw !== '') v = raw;
  else throw new Error('Exact decimal value unavailable (refusing a floating-point approximation)');
  const d = new Decimal(v);
  return dp === undefined ? d.toFixed() : d.toFixed(dp);
}

/** Map a fx_conversion_records row back to the API shape, keeping every amount exact. */
export function conversionFromRow(r: Record<string, any>): ConversionRecord {
  const to = String(r.to_currency);
  const exponent = getCurrency(to)?.exponent ?? 2;
  return {
    conversion_id: r.conversion_id, workspace_id: r.workspace_id, actor_id: r.actor_id, created_at: new Date(r.created_at).toISOString(),
    amount: exactDecimal(r.amount_text, r.amount), from: String(r.from_currency), to, purpose: r.purpose,
    rate: exactDecimal(r.rate_decimal_text, r.rate_decimal), raw: String(r.raw_result),
    result: exactDecimal(r.result_text, r.result, exponent), result_exponent: exponent, method: r.method, snapshotIds: r.snapshot_ids ?? [],
    batchId: r.batch_id ?? null, provider: null, dataset: null, rateType: null, asOf: null, retrievedAt: null,
    freshness: r.freshness, policyVersion: r.policy_version, rounding: r.rounding, indicative: true, certified: false, warnings: [],
    catalogVersion: '', ...(r.official_rate_ref ? { officialRate: r.official_rate_ref } : {}),
  };
}

let singleton: FxStore | null = null;
export function fxStore(): FxStore {
  if (!singleton) singleton = i18nFxStoreKind() === 'supabase' ? new SupabaseFxStore() : new MemoryFxStore();
  return singleton;
}
export function __setFxStoreForTests(s: FxStore | null) { singleton = s; }
