/**
 * Client for the i18n/FX API (spec §15). Unlike lib/api.ts this exposes the
 * contract headers (Idempotency-Key, If-Match/ETag) and the structured error
 * envelope { code, message_key, message, request_id, retryable, fields }.
 */
import { resolveAuth } from "@/lib/api";
import { isIsoDisplayCurrency } from "./iso4217";

const BACKEND_URL = process.env.NEXT_PUBLIC_BACKEND_URL || "";

export interface ApiErrorBody {
  code: string;
  message_key: string;
  message: string;
  request_id?: string;
  retryable?: boolean;
  fields?: Record<string, string>;
  details?: Record<string, unknown>;
}

export class I18nFxError extends Error {
  constructor(public status: number, public body: ApiErrorBody) {
    super(body.message);
  }
  get code() { return this.body.code; }
}

export interface ApiResult<T> { data: T; etag: string | null; replayed: boolean }

export function newIdempotencyKey(): string {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  // Fallback (non-secure contexts lack randomUUID): 128 bits from getRandomValues, hex.
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

export async function request<T>(
  method: "GET" | "POST" | "PATCH" | "DELETE",
  path: string,
  opts: { body?: unknown; idempotencyKey?: string; ifMatch?: number; signal?: AbortSignal } = {},
): Promise<ApiResult<T>> {
  const auth = await resolveAuth();
  if (!auth.ok) {
    throw new I18nFxError(401, { code: "AUTH_EXPIRED", message_key: "errors.auth_expired", message: "Session expired" });
  }
  const headers: Record<string, string> = { ...auth.headers, Accept: "application/json" };
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  if (opts.idempotencyKey) headers["Idempotency-Key"] = opts.idempotencyKey;
  if (opts.ifMatch !== undefined) headers["If-Match"] = `"${opts.ifMatch}"`;

  let res: Response;
  try {
    res = await fetch(`${BACKEND_URL}${path}`, {
      method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: opts.signal,
      cache: "no-store",
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new I18nFxError(0, { code: "NETWORK", message_key: "errors.network", message: "Network error", retryable: true });
  }

  const json = await res.json().catch(() => null);
  if (!res.ok || !json || json.success === false) {
    const e = json?.error;
    throw new I18nFxError(res.status, typeof e === "object" && e?.code
      ? e
      : { code: res.status === 404 ? "NOT_FOUND" : "GENERIC", message_key: "errors.generic", message: typeof e === "string" ? e : res.statusText });
  }
  return {
    data: json.data as T,
    etag: res.headers.get("ETag"),
    replayed: res.headers.get("Idempotent-Replayed") === "true",
  };
}

/** Map an error to a message key under the "errors" namespace. */
export function errorKey(err: unknown): string {
  if (!(err instanceof I18nFxError)) return "generic";
  const f = err.body.fields ?? {};
  if (f.source_locale === "confirmation_required") return "source_locale_confirmation_required";
  if (f.target_locale === "same_as_source") return "same_as_source";
  const k = err.code.toLowerCase();
  return KNOWN_ERROR_KEYS.has(k) ? k : "generic";
}

const KNOWN_ERROR_KEYS = new Set([
  "feature_disabled", "not_found", "validation_failed", "content_blocked", "unsupported_language_pair",
  "unsupported_currency", "provider_unavailable", "fx_rate_unavailable", "stale", "quota_exceeded",
  "version_conflict", "idempotency_conflict", "auth_expired", "network",
]);

// ── Typed endpoints ────────────────────────────────────────────────────────

export interface Capabilities {
  features: Record<"I18N_PREFERENCES" | "TRANSLATION" | "FX" | "FX_INGESTION" | "FX_REPORTING", boolean>;
  ui_locales: Array<{ tag: string; direction: "ltr" | "rtl"; autonym: string; catalog_status: string; enabled: boolean }>;
  unreviewed_preview: boolean;
  format_locales: string[];
  translation: {
    service_status: "UP" | "DOWN";
    limits: { max_code_points: number; max_utf8_bytes: number; file_uploads: boolean };
    pairs: Array<{ source: string; target: string; validation_status: string; enabled: boolean }>;
  } | null;
  currencies: CurrencyCatalog | null;
}

export interface CurrencyInfo {
  code: string; numeric: string; exponent: number; name: string;
  /** true when the latest daily reference batch quotes this currency; null when unknown (older servers omit it). */
  reference_rate?: boolean | null;
  /** member of the Finance-scoped Release 1 catalogue */
  finance_catalog?: boolean;
}
export interface CurrencyCatalog { catalog_version: string; currencies: CurrencyInfo[]; live_rates: false }

/** GET /fx/display-rates: indicative rates into the user's display currency (presentation only). */
export interface DisplayRate {
  rate: string;
  method: string;
  observed_on: string | null;
  status: "INDICATIVE" | "OFFICIAL_FINANCE_APPROVED";
  official_rate_id?: string;
}
export interface DisplayRates {
  to: string;
  to_exponent: number;
  purpose: "display";
  provider: string | null;
  dataset: string | null;
  rate_type: string | null;
  effective_date: string | null;
  retrieved_at: string | null;
  freshness: string;
  fresh_until: string | null;
  policy_version: string;
  indicative: true;
  certified: false;
  live_rates: false;
  warnings: string[];
  rates: Record<string, DisplayRate>;
  unavailable: Record<string, string>;
}

export interface TranslationJob {
  job_id: string;
  status: "PROCESSING" | "COMPLETED" | "FAILED" | "BLOCKED" | "CANCELED";
  source_locale: string;
  target_locale: string;
  model_id: string | null;
  pair_validated: boolean;
  risk_class: "LOW" | "MODERATE" | "HIGH";
  warnings: string[];
  error: { code: string; message: string } | null;
  result?: string | null;
  machine_generated?: true;
  /** Present when the source was "auto": what the service detected. */
  detection?: { language: string | null; confidence: number | null; method: string };
}

export interface TranslationQuota {
  period: string;
  committed: number;
  reserved: number;
  limit: number;
  remaining: number;
  unit: "unicode_code_points";
}

export interface ConversionResult {
  conversion_id: string;
  amount: string;
  from: string;
  to: string;
  rate: string;
  result: string;
  result_exponent: number;
  method: "SAME_CURRENCY" | "DIRECT" | "INVERSE" | "CROSS" | "OFFICIAL" | "OFFICIAL_INVERSE";
  provider: string | null;
  dataset: string | null;
  asOf: string | null;
  freshness: "FRESH" | "DELAYED" | "HARD_STALE" | "HISTORICAL";
  indicative: true;
  certified: false;
  warnings: string[];
  /** Set only when a Finance-approved official rate was used. */
  officialRate?: OfficialRateRef;
}

export interface OfficialRateRef {
  id: string;
  version: string;
  source: string;
  reference: string;
  approved_at: string;
  effective_from: string;
  expires_at: string;
}

export interface ConversionHistoryItem {
  conversion_id: string;
  created_at: string;
  purpose: string;
  amount: string;
  from: string;
  to: string;
  rate: string;
  result: string;
  result_exponent: number;
  method: ConversionResult["method"];
  freshness: ConversionResult["freshness"];
  official_rate_id: string | null;
}

export interface RateStatus {
  available: boolean;
  provider?: string;
  dataset?: string;
  effective_date?: string;
  freshness?: ConversionResult["freshness"];
  live_rates: false;
  official_rates?: { status: "NONE_CONFIGURED" | "LOADED" | "INVALID"; version: string | null; entries: Array<{ id: string; base: string; quote: string }> };
}

export interface GlobalPreferences {
  ui_locale: string | null;
  format_locale: string | null;
  target_locale: string | null;
  display_currency: string | null;
  timezone: string | null;
  version: number;
}

/** The fields a user may PATCH (the backend refuses any other key). */
export type GlobalPreferenceFields = Omit<GlobalPreferences, "version">;
export const PREFERENCE_FIELDS = ["ui_locale", "format_locale", "target_locale", "display_currency", "timezone"] as const;

/** GET/PATCH /me/global-preferences response: what is stored, what is in effect, and the version for If-Match. */
export interface PreferencesResponse {
  stored: (Partial<GlobalPreferenceFields> & Record<string, unknown>) | null;
  resolved: {
    ui_locale: string;
    ui_locale_source: "user" | "workspace" | "default";
    direction: "ltr" | "rtl";
    format_locale: string;
    target_locale: string | null;
    /** null = original currency. */
    display_currency: string | null;
    /** 'user' = a saved choice; 'default' = nothing saved (older servers omit it). */
    display_currency_source?: "user" | "default";
    timezone: string | null;
  };
  version: number;
}

/**
 * Default display currency when the user has saved nothing (local-development reference mode;
 * the server resolves its own). A financial-reporting default, so it is OFF unless configured:
 * NEXT_PUBLIC_FX_DEFAULT_DISPLAY_CURRENCY=<ISO 4217 fiat code> once Finance/Product approve.
 * Unset or invalid → original currency (the behaviour before this option).
 */
export function defaultDisplayCurrency(): string | null {
  const v = (process.env.NEXT_PUBLIC_FX_DEFAULT_DISPLAY_CURRENCY || "").trim();
  return v && isIsoDisplayCurrency(v) ? v : null;
}
/** Saved value for an explicit "Original currency" choice (ISO 4217 XXX = no currency). */
export const ORIGINAL_CURRENCY = "XXX";

/** Effective display currency from a saved value: XXX → original (null); none → the configured default (or original). */
export function effectiveDisplayCurrency(saved: string | null | undefined): string | null {
  if (saved === ORIGINAL_CURRENCY) return null;
  return saved || defaultDisplayCurrency();
}

/** Only the patchable fields of a stored preference row (ids, timestamps etc. dropped). */
export function preferenceFields(stored: PreferencesResponse["stored"]): GlobalPreferenceFields {
  const out = {} as GlobalPreferenceFields;
  for (const k of PREFERENCE_FIELDS) out[k] = (stored?.[k] as string | null | undefined) ?? null;
  return out;
}

export interface TranslationVariant {
  variant_id: string;
  source_locale: string;
  target_locale: string;
  text: string;
  revision: number;
  status: "MACHINE_DRAFT" | "HUMAN_EDITED" | "REVIEW_PENDING" | "APPROVED" | "REJECTED" | "STALE";
  qualified_reviewer_required: boolean;
  machine_generated: boolean;
  model_id: string | null;
  review_item_id: string | null;
  created_by_agent?: string | null;
  updated_at: string;
}

export const i18nFxApi = {
  capabilities: (signal?: AbortSignal) => request<Capabilities>("GET", "/api/v1/global/capabilities", { signal }),
  getPreferences: () => request<PreferencesResponse>("GET", "/api/v1/me/global-preferences"),
  patchPreferences: (patch: Partial<GlobalPreferenceFields>, version: number) =>
    request<PreferencesResponse>("PATCH", "/api/v1/me/global-preferences", { body: patch, ifMatch: version }),
  createTranslation: (
    body: { source_text: string; source_locale: string; target_locale: string; purpose: string; content_class: string },
    idempotencyKey: string,
  ) => request<TranslationJob>("POST", "/api/v1/translations", { body, idempotencyKey }),
  getTranslation: (id: string, signal?: AbortSignal) =>
    request<TranslationJob>("GET", `/api/v1/translations/${encodeURIComponent(id)}`, { signal }),
  cancelTranslation: (id: string) => request<TranslationJob>("DELETE", `/api/v1/translations/${encodeURIComponent(id)}`),
  createVariant: (jobId: string, idempotencyKey: string, text?: string) =>
    request<TranslationVariant>("POST", `/api/v1/translations/${encodeURIComponent(jobId)}/variants`, { body: text === undefined ? {} : { text }, idempotencyKey }),
  listVariants: () => request<TranslationVariant[]>("GET", "/api/v1/translation-variants"),
  /** Picks up Review Queue decisions for pending drafts (the GET is read-only), then returns the list. */
  syncVariantReviews: () => request<TranslationVariant[]>("POST", "/api/v1/translation-variants/sync-reviews", { body: {} }),
  editVariant: (id: string, text: string, revision: number) =>
    request<TranslationVariant>("PATCH", `/api/v1/translation-variants/${encodeURIComponent(id)}`, { body: { text, revision } }),
  submitVariant: (id: string, revision: number) =>
    request<TranslationVariant>("POST", `/api/v1/translation-variants/${encodeURIComponent(id)}/submit-for-review`, { body: { revision } }),
  translationQuota: (signal?: AbortSignal) => request<TranslationQuota>("GET", "/api/v1/translations/quota", { signal }),
  currencies: () => request<CurrencyCatalog>("GET", "/api/v1/fx/currencies"),
  conversionHistory: (limit = 10) => request<ConversionHistoryItem[]>("GET", `/api/v1/fx/conversions?limit=${limit}`),
  rateStatus: () => request<RateStatus>("GET", "/api/v1/fx/status"),
  displayRates: (to: string, signal?: AbortSignal) =>
    request<DisplayRates>("GET", `/api/v1/fx/display-rates?to=${encodeURIComponent(to)}`, { signal }),
  convert: (body: { amount: string; from: string; to: string; purpose: string }, idempotencyKey: string) =>
    request<ConversionResult>("POST", "/api/v1/fx/conversions", { body, idempotencyKey }),
};
