/**
 * FX provider adapter contract. New commercial feeds (Open Exchange Rates, XE,
 * a secondary source) implement this interface; the engine does not change.
 */
import type { RateType } from '../types';

export interface ProviderQuote {
  quote: string;
  rate: string;   // exact decimal string as published
  observation_date: string;
  contributing_providers?: Array<{ key: string; date: string; excluded?: boolean }>;
}

export interface ProviderBatch {
  provider: string;
  dataset: string;
  rate_type: RateType;
  base: string;
  effective_date: string;
  quotes: ProviderQuote[];
}

export interface FxProviderAdapter {
  readonly provider: string;
  readonly dataset: string;
  readonly rateType: RateType;
  /** Latest published batch (or the batch for `date`) for `base` → `quotes`. */
  /** `quotes`: the codes to request; an empty list asks for every quote the provider publishes. */
  fetchBatch(args: { base: string; quotes: string[]; date?: string }): Promise<ProviderBatch>;
}

export class ProviderError extends Error {
  constructor(message: string, readonly transient: boolean, readonly status?: number) {
    super(message);
  }
}
