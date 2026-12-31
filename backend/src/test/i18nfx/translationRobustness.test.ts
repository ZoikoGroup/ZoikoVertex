/**
 * Pre-sandbox robustness fixes (report §24):
 *  - long texts are split to stay within translation-service limits
 *    (64 segments, 1,200 chars/segment, 12,000 chars/request) instead of
 *    failing as UNSUPPORTED_LANGUAGE_PAIR;
 *  - an audit (evidence) failure in the detached job never becomes an
 *    unhandled rejection: the job fails closed, nothing is shown, quota is
 *    handled, and the request-time evidence failure undoes the job.
 * The inference service and the evidence sink are faked. No network or DB.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const h = vi.hoisted(() => ({ failOn: new Set<string>() }));

vi.mock('../../domains/localization/translation/client', () => {
  class TranslationServiceError extends Error {
    constructor(message: string, public kind: string, public status?: number) { super(message); }
  }
  return { TranslationServiceError, translationService: { capabilities: vi.fn(), detect: vi.fn(), translate: vi.fn() } };
});
vi.mock('../../shared/i18nfx/evidence', async (orig) => {
  const m = await orig<typeof import('../../shared/i18nfx/evidence')>();
  return {
    ...m,
    emitEvidence: vi.fn(async (e: Parameters<typeof m.emitEvidence>[0]) => {
      if (h.failOn.has(e.event_type)) throw new Error('audit store unavailable');
      return m.emitEvidence(e);
    }),
  };
});

import { translationService } from '../../domains/localization/translation/client';
import * as orch from '../../domains/localization/translation/orchestrator';
import * as quota from '../../domains/localization/translation/quota';
import { __resetEvidenceForTests, listMemoryEvidence } from '../../shared/i18nfx/evidence';
import type { Principal } from '../../shared/i18nfx/permissions';

const svc = translationService as unknown as { capabilities: any; translate: any };
const P: Principal = { userId: 'u1', workspaceId: 'w1', orgId: null, role: 'CREATOR', isSuperadmin: false };
const MODELS = { models: [{ model_id: 'opus-mt-en-ar', family: 'marian', revision: 'abc', license: 'CC-BY-4.0', pairs: [['en', 'ar']], enabled: true, loaded: true }] };

async function settle(jobId: string) {
  for (let i = 0; i < 100; i++) {
    const j = orch.getTranslation(P, jobId);
    if (j.status !== 'PROCESSING') return j;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('job did not settle');
}

const unhandled: unknown[] = [];
const onUnhandled = (e: unknown) => { unhandled.push(e); };

beforeEach(() => {
  vi.clearAllMocks();
  h.failOn.clear();
  unhandled.length = 0;
  process.on('unhandledRejection', onUnhandled);
  orch.__resetJobsForTests();
  orch.__resetCapabilityCacheForTests();
  quota.__resetQuotaForTests();
  __resetEvidenceForTests();
  process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'true';
  svc.capabilities.mockResolvedValue(MODELS);
  svc.translate.mockImplementation(async ({ segments }: { segments: string[] }) => {
    // Enforce the real service limits (translation-service/app/config.py defaults).
    if (segments.length > 64) { const { TranslationServiceError } = await import('../../domains/localization/translation/client'); throw new (TranslationServiceError as any)('At most 64 segments', 'REJECTED', 422); }
    if (segments.some(s => s.length > 1200) || segments.reduce((n, s) => n + s.length, 0) > 12000) {
      const { TranslationServiceError } = await import('../../domains/localization/translation/client'); throw new (TranslationServiceError as any)('too large', 'REJECTED', 413);
    }
    return { model_id: 'm', revision: 'abc', device: 'cpu', latency_ms: 1, translations: segments.map(s => `T(${s})`) };
  });
});
afterEach(() => { process.off('unhandledRejection', onUnhandled); });

describe('service limits', () => {
  it('splits a 70-sentence text into batches of at most 64 segments and keeps order', async () => {
    const text = Array.from({ length: 70 }, (_, i) => `Sentence number ${'x'.repeat(3)} item ${String.fromCharCode(97 + (i % 26))}.`).join(' ');
    const { job } = await orch.createTranslation(P, { source_text: text, source_locale: 'en', target_locale: 'ar' });
    const done = await settle(job.job_id);
    expect(done.status).toBe('COMPLETED');
    const sizes = svc.translate.mock.calls.map((c: any[]) => c[0].segments.length);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(64);
    expect(sizes.reduce((a: number, b: number) => a + b, 0)).toBeGreaterThanOrEqual(70);
    const out = orch.getTranslation(P, job.job_id).result as string;
    expect(out.indexOf('item a.')).toBeLessThan(out.lastIndexOf('item r.'));
  });

  it('splits a 3,000-character run-on sentence at whitespace so no segment exceeds the per-segment limit', async () => {
    const text = Array.from({ length: 500 }, () => 'words').join(' ') + '.';   // ~3,000 chars, one "sentence"
    const { job } = await orch.createTranslation(P, { source_text: text, source_locale: 'en', target_locale: 'ar' });
    expect((await settle(job.job_id)).status).toBe('COMPLETED');
    const segs: string[] = svc.translate.mock.calls.flatMap((c: any[]) => c[0].segments);
    expect(Math.max(...segs.map(s => s.length))).toBeLessThanOrEqual(orch.MODEL_SEGMENT_CHARS);
  });

  it('splitForModel never cuts a surrogate pair when it has to hard-split', () => {
    const emoji = '😀'.repeat(700);                // 1,400 UTF-16 units, no whitespace
    const parts = orch.splitForModel(emoji, 1001);
    expect(parts.map(p => p.text).join('')).toBe(emoji);
    for (const p of parts) expect(/[\uD800-\uDBFF]$/.test(p.text)).toBe(false);
  });
});

describe('audit failures inside the detached job', () => {
  it('a failed completion record fails the job closed: no result shown, no unhandled rejection', async () => {
    h.failOn.add('translation.completed');
    const { job } = await orch.createTranslation(P, { source_text: 'Hello there.', source_locale: 'en', target_locale: 'ar' });
    const done = await settle(job.job_id);
    expect(done.status).toBe('FAILED');
    expect(done.error?.code).toBe('PROVIDER_UNAVAILABLE');
    expect((done as { result?: unknown }).result ?? null).toBeNull();
    await new Promise(r => setTimeout(r, 20));
    expect(unhandled).toEqual([]);
    // Usage was committed before the audit failed (the model did run): it is not refunded.
    const u = await quota.usage('w1');
    expect(u.reserved).toBe(0);
    expect(u.committed).toBe(Array.from('Hello there.').length);
    expect(listMemoryEvidence({ type: 'translation.failed' }).at(-1)?.metadata).toMatchObject({ code: 'INTERNAL_RECORDING_FAILURE' });
  });

  it('when even the failure record cannot be written, the job still settles and nothing escapes', async () => {
    h.failOn.add('translation.completed'); h.failOn.add('translation.failed');
    const { job } = await orch.createTranslation(P, { source_text: 'Hello there.', source_locale: 'en', target_locale: 'ar' });
    expect((await settle(job.job_id)).status).toBe('FAILED');
    await new Promise(r => setTimeout(r, 20));
    expect(unhandled).toEqual([]);
  });

  it('a failed request record refuses the request, drops the job and releases the reservation', async () => {
    h.failOn.add('translation.requested');
    await expect(orch.createTranslation(P, { source_text: 'Hello there.', source_locale: 'en', target_locale: 'ar' })).rejects.toThrow('audit store unavailable');
    expect(svc.translate).not.toHaveBeenCalled();
    const u = await quota.usage('w1');
    expect(u.reserved).toBe(0);
    expect(u.committed).toBe(0);
  });
});
