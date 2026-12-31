/**
 * User global preferences (spec §04, §13 UserGlobalPreference).
 *
 * Resolution order (spec §04): user explicit → workspace default → browser
 * (first use only, applied client-side) → en-US. Display currency is
 * non-authoritative and is never inferred from language, country, IP or timezone.
 */
import { ApiError } from '../../shared/i18nfx/errors';
import { emitEvidence } from '../../shared/i18nfx/evidence';
import { i18nFxStoreKind } from '../../shared/i18nfx/features';
import type { Principal } from '../../shared/i18nfx/permissions';
import { getDisplayCurrency } from '../fx/iso4217';
import { DEFAULT_UI_LOCALE, enabledUiLocales, isEnabledUiLocale, isSupportedFormatLocale, isValidTimeZone } from './locales';

/**
 * Default display currency when the user has saved nothing. A financial-reporting default
 * (it changes how budgets and spend are presented), so it is OFF unless configured:
 * FX_DEFAULT_DISPLAY_CURRENCY=<ISO 4217 fiat code>, e.g. USD, once Finance/Product approve.
 * Unset or invalid → amounts stay in their original currency (the behaviour before this option).
 * Display only: stored values never change. Never inferred from language, country, IP or timezone.
 */
export function defaultDisplayCurrency(): string | null {
  const v = (process.env.FX_DEFAULT_DISPLAY_CURRENCY || '').trim();
  return v && getDisplayCurrency(v) ? v : null;
}
/**
 * Stored when the user explicitly chooses "Original currency", so a configured default does
 * not override that choice. ISO 4217 'XXX' = "no currency involved"; fits the CHAR(3) column.
 */
export const ORIGINAL_CURRENCY = 'XXX';

/** Resolve a stored display currency: 'XXX' → original (null); a code → it; nothing → the configured default (or original). */
export function resolveDisplayCurrency(stored: string | null | undefined): { code: string | null; source: 'user' | 'default' } {
  if (stored === ORIGINAL_CURRENCY) return { code: null, source: 'user' };
  if (stored && getDisplayCurrency(stored)) return { code: stored, source: 'user' };
  return { code: defaultDisplayCurrency(), source: 'default' };
}

export interface UserGlobalPreference {
  user_id: string;
  workspace_id: string;
  ui_locale: string | null;
  format_locale: string | null;
  target_locale: string | null;      // preferred translation target (language tag)
  display_currency: string | null;
  timezone: string | null;
  version: number;
  updated_at: string;
}

export interface PreferenceStore {
  get(userId: string, workspaceId: string): Promise<UserGlobalPreference | null>;
  /** Compare-and-set on version. Returns null when the version no longer matches. */
  put(pref: UserGlobalPreference, expectedVersion: number): Promise<UserGlobalPreference | null>;
}

export class MemoryPreferenceStore implements PreferenceStore {
  private rows = new Map<string, UserGlobalPreference>();
  private k(u: string, w: string) { return `${w}|${u}`; }
  async get(userId: string, workspaceId: string) {
    const r = this.rows.get(this.k(userId, workspaceId));
    return r ? { ...r } : null;
  }
  async put(pref: UserGlobalPreference, expectedVersion: number) {
    const key = this.k(pref.user_id, pref.workspace_id);
    const current = this.rows.get(key);
    if ((current?.version ?? 0) !== expectedVersion) return null;
    this.rows.set(key, { ...pref });
    return { ...pref };
  }
}

export class SupabasePreferenceStore implements PreferenceStore {
  private async db() { return (await import('../../shared/supabase')).supabaseAdmin; }
  async get(userId: string, workspaceId: string) {
    const { data, error } = await (await this.db()).from('user_global_preferences').select('*')
      .eq('user_id', userId).eq('workspace_id', workspaceId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as UserGlobalPreference) ?? null;
  }
  async put(pref: UserGlobalPreference, expectedVersion: number) {
    const db = await this.db();
    if (expectedVersion === 0) {
      const { data, error } = await db.from('user_global_preferences').insert(pref).select('*').maybeSingle();
      if (error) { if ((error as any).code === '23505') return null; throw new Error(error.message); }
      return data as UserGlobalPreference;
    }
    const { data, error } = await db.from('user_global_preferences').update(pref)
      .eq('user_id', pref.user_id).eq('workspace_id', pref.workspace_id).eq('version', expectedVersion)
      .select('*').maybeSingle();
    if (error) throw new Error(error.message);
    return (data as UserGlobalPreference) ?? null;
  }
}

let store: PreferenceStore | null = null;
export function preferenceStore(): PreferenceStore {
  if (!store) store = i18nFxStoreKind() === 'supabase' ? new SupabasePreferenceStore() : new MemoryPreferenceStore();
  return store;
}
export function __setPreferenceStoreForTests(s: PreferenceStore | null) { store = s; }

export interface ResolvedPreferences {
  stored: UserGlobalPreference | null;
  resolved: {
    ui_locale: string;
    ui_locale_source: 'user' | 'workspace' | 'default';
    direction: 'ltr' | 'rtl';
    format_locale: string;
    target_locale: string | null;
    /** null = show amounts in their original currency. */
    display_currency: string | null;
    /** 'user' = saved choice (a currency or "Original currency"); 'default' = USD product default. */
    display_currency_source: 'user' | 'default';
    timezone: string | null;
  };
  version: number;
}

export async function getPreferences(p: Principal): Promise<ResolvedPreferences> {
  const stored = await preferenceStore().get(p.userId, p.workspaceId);
  // A stored locale that has since been disabled falls back visibly to the default.
  const uiOk = stored?.ui_locale && isEnabledUiLocale(stored.ui_locale);
  const ui = uiOk ? stored!.ui_locale! : DEFAULT_UI_LOCALE;
  const loc = enabledUiLocales().find(l => l.tag === ui);
  const cur = resolveDisplayCurrency(stored?.display_currency);
  return {
    stored,
    resolved: {
      ui_locale: ui,
      ui_locale_source: uiOk ? 'user' : 'default',   // workspace defaults: not yet configurable (WP1 decision)
      direction: loc?.direction ?? 'ltr',
      // A stored format locale outside the 30-locale allowlist (e.g. en-AU before 2026-12-26) is ignored.
      format_locale: stored?.format_locale && isSupportedFormatLocale(stored.format_locale) ? stored.format_locale : ui,
      target_locale: stored?.target_locale ?? null,
      display_currency: cur.code,
      display_currency_source: cur.source,
      timezone: stored?.timezone ?? null,
    },
    version: stored?.version ?? 0,
  };
}

const TARGET_LANGS = ['en', 'hi', 'ar', 'fr', 'es', 'de', 'pt', 'ja', 'zh'];

export async function patchPreferences(p: Principal, body: Record<string, unknown>, ifMatch: number | null): Promise<ResolvedPreferences> {
  if (ifMatch === null) throw new ApiError('MALFORMED_REQUEST', 'If-Match (or body.version) is required for updates', { fields: { version: 'required' } });

  const allowed = ['ui_locale', 'format_locale', 'target_locale', 'display_currency', 'timezone'];
  const unknown = Object.keys(body).filter(k => !allowed.includes(k) && k !== 'version');
  if (unknown.length) throw new ApiError('VALIDATION_FAILED', 'Unknown preference fields', { fields: Object.fromEntries(unknown.map(k => [k, 'unknown_field'])) });

  const fields: Record<string, string> = {};
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k);
  if (has('ui_locale') && body.ui_locale !== null && !isEnabledUiLocale(body.ui_locale)) fields.ui_locale = 'not_enabled';
  if (has('format_locale') && body.format_locale !== null && !isSupportedFormatLocale(body.format_locale)) fields.format_locale = 'unsupported';
  if (has('target_locale') && body.target_locale !== null && !(typeof body.target_locale === 'string' && TARGET_LANGS.includes(body.target_locale))) fields.target_locale = 'unsupported';
  if (has('display_currency') && body.display_currency !== null && body.display_currency !== ORIGINAL_CURRENCY && !getDisplayCurrency(body.display_currency)) fields.display_currency = 'unsupported_currency';
  if (has('timezone') && body.timezone !== null && !isValidTimeZone(body.timezone)) fields.timezone = 'invalid_iana_timezone';
  if (Object.keys(fields).length) throw new ApiError('VALIDATION_FAILED', 'Invalid preference values', { fields });

  const current = await preferenceStore().get(p.userId, p.workspaceId);
  const currentVersion = current?.version ?? 0;
  if (currentVersion !== ifMatch) {
    throw new ApiError('VERSION_CONFLICT', 'Preferences were changed elsewhere; reload and retry', { details: { current_version: currentVersion } });
  }

  const next: UserGlobalPreference = {
    user_id: p.userId,
    workspace_id: p.workspaceId,
    ui_locale: has('ui_locale') ? (body.ui_locale as string | null) : current?.ui_locale ?? null,
    format_locale: has('format_locale') ? (body.format_locale as string | null) : current?.format_locale ?? null,
    target_locale: has('target_locale') ? (body.target_locale as string | null) : current?.target_locale ?? null,
    display_currency: has('display_currency') ? (body.display_currency as string | null) : current?.display_currency ?? null,
    timezone: has('timezone') ? (body.timezone as string | null) : current?.timezone ?? null,
    version: currentVersion + 1,
    updated_at: new Date().toISOString(),
  };
  const saved = await preferenceStore().put(next, currentVersion);
  if (!saved) throw new ApiError('VERSION_CONFLICT', 'Preferences were changed elsewhere; reload and retry');

  await emitEvidence({
    event_type: 'preference.updated',
    workspace_id: p.workspaceId,
    actor_id: p.userId,
    actor_role: p.role,
    object_type: 'user_global_preference',
    object_id: `${p.workspaceId}:${p.userId}`,
    metadata: { version: saved.version, fields: Object.keys(body).filter(k => k !== 'version').join(',') },
  });
  return getPreferences(p);
}
