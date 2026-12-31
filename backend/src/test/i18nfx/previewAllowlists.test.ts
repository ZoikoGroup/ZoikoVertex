/**
 * Local-preview allowlists only ever NARROW what the unvalidated/unreviewed preview switches
 * allow. They never enable anything by themselves, and production ignores the switches.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { pairPolicy, pairUsable } from '../../domains/localization/translation/routing';
import { enabledUiLocales } from '../../domains/localization/locales';

const KEYS = ['TRANSLATION_ALLOW_UNVALIDATED_PAIRS', 'TRANSLATION_PREVIEW_PAIRS', 'I18N_ALLOW_UNREVIEWED_PREVIEW', 'I18N_PREVIEW_LOCALES', 'NODE_ENV'];
const saved = Object.fromEntries(KEYS.map(k => [k, process.env[k]]));
afterEach(() => { for (const k of KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

const tags = () => enabledUiLocales().map(l => l.tag);

describe('TRANSLATION_PREVIEW_PAIRS', () => {
  it('does nothing on its own: pending pairs stay unusable without the unvalidated switch', () => {
    delete process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS;
    process.env.TRANSLATION_PREVIEW_PAIRS = 'en-fr';
    expect(pairUsable(pairPolicy('en', 'fr')!)).toBe(false);
  });

  it('narrows the unvalidated switch to the listed pairs', () => {
    process.env.NODE_ENV = 'development';
    process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'true';
    process.env.TRANSLATION_PREVIEW_PAIRS = 'en-fr, en-es';
    expect(pairUsable(pairPolicy('en', 'fr')!)).toBe(true);
    expect(pairUsable(pairPolicy('en', 'es')!)).toBe(true);
    expect(pairUsable(pairPolicy('en', 'hi')!)).toBe(false);
    expect(pairUsable(pairPolicy('fr', 'en')!)).toBe(false);
  });

  it('unset or empty keeps the previous behaviour (all pending pairs under the switch)', () => {
    process.env.NODE_ENV = 'development';
    process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'true';
    delete process.env.TRANSLATION_PREVIEW_PAIRS;
    expect(pairUsable(pairPolicy('en', 'hi')!)).toBe(true);
    process.env.TRANSLATION_PREVIEW_PAIRS = ' ';
    expect(pairUsable(pairPolicy('en', 'hi')!)).toBe(true);
  });

  it('production ignores both', () => {
    process.env.NODE_ENV = 'production';
    process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'true';
    process.env.TRANSLATION_PREVIEW_PAIRS = 'en-fr';
    expect(pairUsable(pairPolicy('en', 'fr')!)).toBe(false);
  });
});

describe('I18N_PREVIEW_LOCALES', () => {
  it('does nothing on its own', () => {
    delete process.env.I18N_ALLOW_UNREVIEWED_PREVIEW;
    process.env.I18N_PREVIEW_LOCALES = 'fr-FR';
    expect(tags()).toEqual(['en-US']);
  });

  it('narrows unreviewed preview to the listed drafts', () => {
    process.env.NODE_ENV = 'development';
    process.env.I18N_ALLOW_UNREVIEWED_PREVIEW = 'true';
    process.env.I18N_PREVIEW_LOCALES = 'fr-FR,de-DE';
    expect(tags()).toEqual(['en-US', 'fr-FR', 'de-DE']);
  });

  it('production ignores both', () => {
    process.env.NODE_ENV = 'production';
    process.env.I18N_ALLOW_UNREVIEWED_PREVIEW = 'true';
    process.env.I18N_PREVIEW_LOCALES = 'fr-FR';
    expect(tags()).toEqual(['en-US']);
  });
});
