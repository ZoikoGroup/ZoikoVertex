/** Domain types for the FX service (spec §09–§13). Amounts and rates are decimal strings. */

export type RateType = 'DAILY_REFERENCE_BLENDED' | 'DAILY_REFERENCE' | 'OFFICIAL_FINANCE_APPROVED';
export type BatchStatus = 'ACCEPTED' | 'QUARANTINED' | 'SUPERSEDED';
export type QuoteStatus = 'ACCEPTED' | 'QUARANTINED';

export interface FxQuote {
  snapshot_id: string;
  quote: string;                     // ISO code; units of `quote` per 1 unit of batch base
  rate: string;                      // canonical decimal string as published (no float round-trip)
  status: QuoteStatus;
  quarantine_reason?: string;
  provider_observation_id: string;   // provider|dataset|base|quote|date
  contributing_providers?: Array<{ key: string; date: string; excluded?: boolean }>;
}

/** One atomic snapshot: all quotes from one source, one base, one publication date. */
export interface FxBatch {
  batch_id: string;
  provider: string;                  // e.g. FRANKFURTER
  dataset: string;                   // e.g. BLENDED or ECB
  rate_type: RateType;
  base: string;
  effective_date: string;            // YYYY-MM-DD publication date (provider timestamp, not retrieval time)
  retrieved_at: string;              // ISO instant
  status: BatchStatus;
  supersedes_id: string | null;
  superseded_by: string | null;
  checksum: string;                  // sha256 over canonical quote list
  catalog_version: string;
  missing_currencies: string[];
  quotes: FxQuote[];
}

export type Freshness = 'FRESH' | 'DELAYED' | 'HARD_STALE' | 'HISTORICAL';
export type ConversionMethod = 'SAME_CURRENCY' | 'DIRECT' | 'INVERSE' | 'CROSS' | 'OFFICIAL' | 'OFFICIAL_INVERSE';
export type ConversionPurpose = 'indicative' | 'reporting' | 'billing_estimate' | 'budget_planning';

export interface FxPolicy {
  policy_version: string;
  status: 'DRAFT_UNAPPROVED' | 'ACTIVE';
  reporting_currency: string | null;   // null until Finance approves one
  rate_source_order: Array<{ provider: string; dataset: string }>;
  rounding: 'HALF_EVEN' | 'HALF_UP';
  allowed_purposes: ConversionPurpose[];
  approved_by: string | null;
  effective_from: string | null;
}

export interface ConversionResult {
  conversion_id: string;
  amount: string;
  from: string;
  to: string;
  purpose: ConversionPurpose;
  rate: string;
  raw: string;
  result: string;
  result_exponent: number;
  method: ConversionMethod;
  snapshotIds: string[];
  batchId: string | null;
  provider: string | null;
  dataset: string | null;
  rateType: RateType | null;
  asOf: string | null;             // effective (publication) date of the rate
  retrievedAt: string | null;
  freshness: Freshness;
  policyVersion: string;
  rounding: 'HALF_EVEN' | 'HALF_UP';
  indicative: true;
  certified: false;
  warnings: string[];
  catalogVersion: string;
  /** Present only when a Finance-approved official rate (FX_OFFICIAL_RATES_FILE) was applied. */
  officialRate?: { id: string; version: string; source: string; reference: string; approved_at: string; effective_from: string; expires_at: string };
}
