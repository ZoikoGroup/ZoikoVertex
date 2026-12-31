/**
 * 30-locale catalogue (ZoikoVertex_Global_Language_Dropdown v1.0, 2026-12-26): the registry offers
 * exactly these locales, refuses every other tag, gates release 3, and resolves a stale saved
 * preference to en-US.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { enabledUiLocales, FORMAT_LOCALES, isEnabledUiLocale, isSupportedFormatLocale, UI_LOCALES } from '../../domains/localization/locales';
import { __setPreferenceStoreForTests, getPreferences, patchPreferences, type PreferenceStore, type UserGlobalPreference } from '../../domains/localization/preferences';

const SPEC = [
  'en-US', 'en-GB', 'es-ES', 'fr-FR', 'de-DE', 'pt-BR', 'ar-SA', 'hi-IN', 'ja-JP', 'zh-Hans-CN',
  'es-MX', 'pt-PT', 'it-IT', 'nl-NL', 'ko-KR', 'zh-Hant-TW', 'fr-CA', 'fr-SN', 'ar-MA', 'sw-KE',
  'id-ID', 'tr-TR', 'bn-BD', 'vi-VN', 'th-TH', 'pl-PL', 'ru-RU', 'ms-MY', 'ur-PK', 'fil-PH',
];
const REMOVED = ['en-IN', 'en-AU', 'en-CA', 'de-AT', 'ar-AE', 'he-IL', 'uk-UA', 'sv-SE'];

afterEach(() => { vi.unstubAllEnvs(); __setPreferenceStoreForTests(null); });

function previewAll() {
  vi.stubEnv('NODE_ENV', 'development');
  vi.stubEnv('I18N_ALLOW_UNREVIEWED_PREVIEW', 'true');
  vi.stubEnv('I18N_PREVIEW_LOCALES', '');
}

describe('30-locale registry', () => {
  it('lists exactly the specified locales, in the specified order and releases', () => {
    expect(UI_LOCALES.map(l => l.tag)).toEqual(SPEC);
    expect(UI_LOCALES.filter(l => l.release === 1)).toHaveLength(10);
    expect(UI_LOCALES.filter(l => l.release === 2)).toHaveLength(10);
    expect(UI_LOCALES.filter(l => l.release === 3)).toHaveLength(10);
    expect(UI_LOCALES.filter(l => l.direction === 'rtl').map(l => l.tag)).toEqual(['ar-SA', 'ar-MA', 'ur-PK']);
    expect(FORMAT_LOCALES).toEqual(SPEC);
  });

  it('never offers or accepts a removed locale, even in local preview', () => {
    previewAll();
    for (const t of REMOVED) {
      expect(isEnabledUiLocale(t), t).toBe(false);
      expect(isSupportedFormatLocale(t), t).toBe(false);
    }
  });

  it('production offers only REVIEWED locales (en-US today)', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('I18N_ALLOW_UNREVIEWED_PREVIEW', 'true');
    expect(enabledUiLocales().map(l => l.tag)).toEqual(['en-US']);
  });

  it('a REVIEWED release-3 locale still needs formal approval', async () => {
    const mod = await import('../../domains/localization/locales');
    const id = mod.UI_LOCALES.find(l => l.tag === 'id-ID')!;
    const before = id.catalog_status;
    try {
      (id as { catalog_status: string }).catalog_status = 'REVIEWED';
      vi.stubEnv('NODE_ENV', 'production');
      expect(mod.isEnabledUiLocale('id-ID')).toBe(false);
      vi.stubEnv('I18N_RELEASE3_APPROVED', 'true');
      expect(mod.isEnabledUiLocale('id-ID')).toBe(true);
    } finally {
      (id as { catalog_status: string }).catalog_status = before;
    }
  });
});

describe('saved preferences outside the catalogue', () => {
  const P = { userId: 'u1', workspaceId: 'w1' } as any;
  function storeWith(pref: Partial<UserGlobalPreference>): PreferenceStore {
    const row: UserGlobalPreference = { user_id: 'u1', workspace_id: 'w1', ui_locale: null, format_locale: null, target_locale: null,
      display_currency: null, timezone: null, version: 3, updated_at: '2026-12-25T00:00:00Z', ...pref };
    return { get: async () => row, put: async () => null } as unknown as PreferenceStore;
  }

  it('a stored removed UI locale resolves to en-US (and its format locale is ignored)', async () => {
    previewAll();
    __setPreferenceStoreForTests(storeWith({ ui_locale: 'he-IL', format_locale: 'en-AU' }));
    const r = await getPreferences(P);
    expect(r.resolved).toMatchObject({ ui_locale: 'en-US', ui_locale_source: 'default', direction: 'ltr', format_locale: 'en-US' });
  });

  it('a stored supported locale is kept, with its direction', async () => {
    previewAll();
    __setPreferenceStoreForTests(storeWith({ ui_locale: 'ar-MA', format_locale: 'fr-SN' }));
    const r = await getPreferences(P);
    expect(r.resolved).toMatchObject({ ui_locale: 'ar-MA', ui_locale_source: 'user', direction: 'rtl', format_locale: 'fr-SN' });
  });

  it('saving a removed locale is refused', async () => {
    previewAll();
    __setPreferenceStoreForTests(storeWith({}));
    await expect(patchPreferences(P, { ui_locale: 'en-AU' }, 3)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(patchPreferences(P, { format_locale: 'sv-SE' }, 3)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
