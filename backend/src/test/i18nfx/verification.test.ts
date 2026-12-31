/**
 * Pre-sandbox verification (report §24.8): cross-cutting checks that are
 * not tied to one feature.
 *  1. Deterministic currency arithmetic: applyRate is checked against an
 *     independent exact rational implementation (BigInt) on 2,000 seeded
 *     random cases, for HALF_EVEN / HALF_UP (the supported methods) and exponents 0, 2, 3.
 *  2. Audit privacy: after real translation, draft and conversion flows, no
 *     evidence record contains the source text, the translation, an amount or
 *     a result.
 * The inference service is faked; FX data is a stubbed provider response.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../../domains/localization/translation/client', () => {
  class TranslationServiceError extends Error {
    constructor(message: string, public kind: string, public status?: number) { super(message); }
  }
  return { TranslationServiceError, translationService: { capabilities: vi.fn(), detect: vi.fn(), translate: vi.fn() } };
});

import { applyRate } from '../../domains/fx/conversion';
import { D } from '../../domains/fx/money';
import { translationService } from '../../domains/localization/translation/client';
import * as orch from '../../domains/localization/translation/orchestrator';
import * as quota from '../../domains/localization/translation/quota';
import { createVariant, __resetVariantsForTests } from '../../domains/localization/translation/variants';
import { __resetEvidenceForTests, listMemoryEvidence } from '../../shared/i18nfx/evidence';
import { MemoryFxStore, __setFxStoreForTests } from '../../domains/fx/store';
import { FrankfurterAdapter } from '../../domains/fx/providers/frankfurter';
import { ingestLatest } from '../../domains/fx/ingestion';
import { convert } from '../../domains/fx/fxService';
import type { Principal } from '../../shared/i18nfx/permissions';

// ── 1. Independent exact arithmetic ─────────────────────────────────────────
function parse(s: string): { n: bigint; scale: number } {
  const neg = s.startsWith('-');
  const [i, f = ''] = (neg ? s.slice(1) : s).split('.');
  const n = BigInt(i + f) * (neg ? -1n : 1n);
  return { n, scale: f.length };
}
/** round(n / 10^scale, exp) with the given mode, exact; returns a fixed string with `exp` decimals. */
function roundExact(n: bigint, scale: number, exp: number, mode: 'HALF_EVEN' | 'HALF_UP'): string {
  const neg = n < 0n; let a = neg ? -n : n;
  let q: bigint;
  if (scale <= exp) q = a * 10n ** BigInt(exp - scale);
  else {
    const div = 10n ** BigInt(scale - exp);
    q = a / div; const r = a % div; const twice = r * 2n;
    if (mode === 'HALF_UP') { if (twice >= div) q += 1n; }
    else if (mode === 'HALF_EVEN') { if (twice > div || (twice === div && q % 2n === 1n)) q += 1n; }
  }
  a = q;
  let s = a.toString().padStart(exp + 1, '0');
  if (exp > 0) s = s.slice(0, -exp) + '.' + s.slice(-exp);
  return (neg && a !== 0n ? '-' : '') + s;
}

function rng(seed: number) { return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; }; }

describe('deterministic currency arithmetic (independent BigInt cross-check)', () => {
  it('applyRate matches exact rational arithmetic on 2,000 seeded random cases', () => {
    const r = rng(20261224);
    const digits = (n: number) => Array.from({ length: n }, () => Math.floor(r() * 10)).join('');
    let checked = 0;
    for (let i = 0; i < 2000; i++) {
      const amount = `${String(Math.floor(r() * 1e9))}.${digits(1 + Math.floor(r() * 6))}`;
      const rate = `${String(Math.floor(r() * 400))}.${digits(1 + Math.floor(r() * 18))}`.replace(/^0\.0*$/, '0.5');
      if (new D(rate).isZero()) continue;
      const exp = [0, 2, 3][i % 3];
      const mode = (['HALF_EVEN', 'HALF_UP'] as const)[Math.floor(i / 3) % 2];
      const got = applyRate(new D(amount), new D(rate), exp, mode);
      const A = parse(amount); const R = parse(rate);
      const product = A.n * R.n; const scale = A.scale + R.scale;
      expect(got.result, `${amount} × ${rate} @${exp} ${mode}`).toBe(roundExact(product, scale, exp, mode));
      // The raw product is exact (no float anywhere): compare as rationals.
      const raw = parse(got.raw);
      expect(raw.n * 10n ** BigInt(scale) === product * 10n ** BigInt(raw.scale), `raw ${amount} × ${rate}`).toBe(true);
      checked++;
    }
    expect(checked).toBeGreaterThan(1900);
  });

  it('an unsupported rounding method or exponent is refused, never silently defaulted', () => {
    expect(() => applyRate(new D('1.005'), new D('1'), 2, 'DOWN' as never)).toThrow(/Unsupported rounding method/);
    expect(() => applyRate(new D('1.005'), new D('1'), 13, 'HALF_EVEN')).toThrow(/exponent/);
    expect(() => applyRate(new D('1.005'), new D('1'), -1, 'HALF_EVEN')).toThrow(/exponent/);
  });

  it('the same inputs always give the same output (no hidden state)', () => {
    const a = applyRate(new D('1234567.891'), new D('0.000123456789012345678'), 2, 'HALF_EVEN');
    for (let i = 0; i < 100; i++) expect(applyRate(new D('1234567.891'), new D('0.000123456789012345678'), 2, 'HALF_EVEN')).toEqual(a);
  });
});

// ── 2. Audit privacy ────────────────────────────────────────────────────────
const svc = translationService as unknown as { capabilities: any; translate: any };
const P: Principal = { userId: 'u1', workspaceId: 'w1', orgId: null, role: 'CREATOR', isSuperadmin: false };
const SOURCE = 'Confidential launch plan for Project Zephyr ships 2027-03-04.';
const OUTPUT = 'MOCK-TRANSLATION-OUTPUT-zephyr';

beforeEach(() => {
  vi.clearAllMocks();
  orch.__resetJobsForTests(); orch.__resetCapabilityCacheForTests(); quota.__resetQuotaForTests();
  __resetEvidenceForTests(); __resetVariantsForTests();
  process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'true';
  process.env.FEATURE_FX_ENABLED = 'true';
  svc.capabilities.mockResolvedValue({ models: [{ model_id: 'opus-mt-en-ar', family: 'marian', revision: 'abc', license: 'CC-BY-4.0', pairs: [['en', 'ar']], enabled: true, loaded: true }] });
  // Copies protected-value placeholders through, so the output keeps the date.
  svc.translate.mockImplementation(async ({ segments }: { segments: string[] }) => ({ model_id: 'm', revision: 'abc', device: 'cpu', latency_ms: 1, translations: segments.map(s => `${OUTPUT} ${s.replace(/[A-Za-z]+/g, '')}`) }));
});

describe('audit privacy', () => {
  it('no evidence record carries source text, translated text, amounts or results', async () => {
    const { job } = await orch.createTranslation(P, { source_text: SOURCE, source_locale: 'en', target_locale: 'ar', purpose: 'draft_assist' });
    for (let i = 0; i < 100 && orch.getTranslation(P, job.job_id).status === 'PROCESSING'; i++) await new Promise(r => setTimeout(r, 5));
    expect(orch.getTranslation(P, job.job_id).status).toBe('COMPLETED');
    await createVariant(P, job.job_id, {});

    const store = new MemoryFxStore();
    const rows = '[{"date":"2026-12-22","base":"EUR","quote":"USD","rate":1.10},{"date":"2026-12-22","base":"EUR","quote":"GBP","rate":0.88}]';
    await ingestLatest(new FrankfurterAdapter({ fetchImpl: (async () => new Response(rows, { status: 200 })) as unknown as typeof fetch, sleep: async () => {} }), store, { now: new Date('2026-12-22T17:00:00Z') });
    __setFxStoreForTests(store);
    const c = await convert(P, { amount: '98765.4321', from: 'USD', to: 'GBP', purpose: 'indicative' }, { now: new Date('2026-12-23T09:00:00Z') });
    __setFxStoreForTests(null);

    const ev = listMemoryEvidence();
    expect(ev.map(e => e.event_type)).toEqual(expect.arrayContaining(['translation.requested', 'translation.completed', 'fx.conversion.completed']));
    expect(ev.some(e => e.event_type.startsWith('variant.'))).toBe(true);
    const blob = JSON.stringify(ev);
    for (const secret of ['Zephyr', 'Confidential', OUTPUT, '98765', c.result, c.raw]) {
      expect(blob, `evidence must not contain ${secret}`).not.toContain(secret);
    }
  });
});
