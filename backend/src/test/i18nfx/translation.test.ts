/**
 * T02/T03/T04 — content protection, DLP, routing and orchestrator behaviour.
 * The inference service is mocked: these tests prove the orchestration rules,
 * NOT translation quality (that is the Phase 10 benchmark + human review).
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  findProtectedSpans, encodePlaceholders, decodePlaceholders, planSegments, translatableRuns, assembleSegments, verifyPreserved,
} from '../../domains/localization/translation/protection';
import { classifyForTranslation } from '../../domains/localization/translation/dlp';
import { routeCandidates, pairPolicy, PAIR_POLICIES } from '../../domains/localization/translation/routing';

vi.mock('../../domains/localization/translation/client', () => {
  class TranslationServiceError extends Error {
    constructor(message: string, public kind: string, public status?: number) { super(message); }
  }
  return {
    TranslationServiceError,
    translationService: { capabilities: vi.fn(), detect: vi.fn(), translate: vi.fn() },
  };
});
import { translationService } from '../../domains/localization/translation/client';
import * as orch from '../../domains/localization/translation/orchestrator';
import * as quota from '../../domains/localization/translation/quota';
import { createVariant, editVariant, __resetVariantsForTests } from '../../domains/localization/translation/variants';
import { proposeEntry, decideEntry, __resetGlossaryForTests } from '../../domains/localization/translation/glossary';
import { __resetEvidenceForTests, listMemoryEvidence } from '../../shared/i18nfx/evidence';
import type { Principal } from '../../shared/i18nfx/permissions';

const svc = translationService as unknown as { capabilities: any; detect: any; translate: any };
const P: Principal = { userId: 'u1', workspaceId: 'w1', orgId: null, role: 'CREATOR', isSuperadmin: false };
const P2: Principal = { ...P, userId: 'u2' };
const OTHER_WS: Principal = { ...P, workspaceId: 'w2' };
const MODELS = {
  models: [
    { model_id: 'opus-mt-en-ar', family: 'marian', revision: 'abc', license: 'CC-BY-4.0', pairs: [['en', 'ar']], enabled: true, loaded: true },
    { model_id: 'indictrans2-en-indic-dist-200m', family: 'indictrans2', revision: 'def', license: 'MIT', pairs: [['en', 'hi']], enabled: true, loaded: true },
    { model_id: 'madlad400-3b-mt', family: 'madlad', revision: 'n/a', license: 'Apache-2.0', pairs: [['en', 'hi'], ['en', 'ar']], enabled: false, loaded: false },
  ],
};

async function settle(jobId: string, p = P) {
  for (let i = 0; i < 50; i++) {
    const j = orch.getTranslation(p, jobId);
    if (j.status !== 'PROCESSING') return j;
    await new Promise(r => setTimeout(r, 5));
  }
  throw new Error('job did not settle');
}

beforeEach(() => {
  vi.clearAllMocks();
  orch.__resetJobsForTests();
  orch.__resetCapabilityCacheForTests();
  quota.__resetQuotaForTests();
  __resetEvidenceForTests();
  __resetVariantsForTests();
  __resetGlossaryForTests();
  process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'true';
  delete process.env.TRANSLATION_MONTHLY_CHAR_QUOTA;
  svc.capabilities.mockResolvedValue(MODELS);
  // Echo-style fake model: prefixes runs, copies markers through.
  svc.translate.mockImplementation(async ({ segments }: any) => ({ model_id: 'm', revision: 'abc', device: 'cpu', latency_ms: 1, translations: segments.map((s: string) => `T(${s})`) }));
});

describe('content protection', () => {
  const text = 'Visit https://zoiko.com/x?a=1 or mail ops@zoiko.com, @zoiko #Launch2026 costs $49.99 by 2026-12-31 for {{first_name}} and 3 seats.';
  it('finds every protected class', () => {
    const kinds = findProtectedSpans(text).map(s => `${s.kind}:${s.value}`);
    expect(kinds).toEqual(expect.arrayContaining([
      'URL:https://zoiko.com/x?a=1', 'EMAIL:ops@zoiko.com', 'MENTION:@zoiko', 'HASHTAG:#Launch2026',
      'MONEY:$49.99', 'DATE:2026-12-31', 'VARIABLE:{{first_name}}', 'NUMBER:3',
    ]));
  });
  it('placeholder round-trip restores values exactly', () => {
    const spans = findProtectedSpans(text);
    const enc = encodePlaceholders(text, spans);
    expect(enc.text).not.toContain('zoiko.com');
    const dec = decodePlaceholders(enc.text, spans);
    expect(dec.ok && dec.text).toBe(text);
  });
  it('detects missing, duplicated and invented markers', () => {
    const spans = findProtectedSpans('Go to https://a.io now');
    expect(decodePlaceholders('Allez maintenant', spans)).toMatchObject({ ok: false, problem: 'MISSING' });
    expect(decodePlaceholders('[1] [1]', spans)).toMatchObject({ ok: false, problem: 'DUPLICATE' });
    expect(decodePlaceholders('[1] [7]', spans)).toMatchObject({ ok: false, problem: 'UNEXPECTED' });
  });
  it('segment strategy preserves spans by construction', () => {
    const t = 'Hello @team, see https://a.io today';
    const spans = findProtectedSpans(t);
    const plan = planSegments(t, spans);
    const runs = translatableRuns(plan);
    const out = assembleSegments(plan, runs.map(r => r.toUpperCase()));
    expect(out).toBe('HELLO @team, SEE https://a.io TODAY');
    expect(verifyPreserved(out, spans).ok).toBe(true);
  });
  it('glossary: do-not-translate passes through; target term is substituted', () => {
    const spans = findProtectedSpans('ZoikoVertex Command Center', [{ term: 'ZoikoVertex' }, { term: 'Command Center', replacement: 'مركز القيادة' }]);
    const enc = encodePlaceholders('ZoikoVertex Command Center', spans);
    const dec = decodePlaceholders(enc.text, spans);
    expect(dec.ok && dec.text).toBe('ZoikoVertex مركز القيادة');
  });
  it('only allow-listed HTML tags are protected; scripts are not treated as markup', () => {
    const kinds = findProtectedSpans('<b>Hi</b> <script>x</script>').map(s => s.value);
    expect(kinds).toEqual(['<b>', '</b>']);
  });
});

describe('DLP gate', () => {
  it.each([
    ['-----BEGIN RSA PRIVATE KEY-----', 'SECRET_OR_CREDENTIAL'],
    ['key AKIAABCDEFGHIJKLMNOP', 'SECRET_OR_CREDENTIAL'],
    ['password: hunter2hunter2', 'SECRET_OR_CREDENTIAL'],
    ['card 4111 1111 1111 1111 thanks', 'PAYMENT_CARD'],
  ])('blocks %j', (t, reason) => expect(classifyForTranslation(t)).toMatchObject({ allowed: false, reason }));
  it('allows ordinary text and flags personal data', () => {
    expect(classifyForTranslation('Call me at 555-123-4567 or a@b.co')).toMatchObject({ allowed: true, findings: ['EMAIL_ADDRESS', 'PHONE_NUMBER'] });
    expect(classifyForTranslation('Order 1234 5678 shipped')).toMatchObject({ allowed: true });
  });
});

describe('routing', () => {
  it('never routes to a disabled model; no fallback outside the pair list', () => {
    expect(routeCandidates(pairPolicy('en', 'hi')!, 'general', MODELS.models as any)).toEqual(['indictrans2-en-indic-dist-200m']);
    // No pivoting through English: a pair is routable only if it is listed.
    expect(pairPolicy('fr', 'de')).toBeUndefined();
    expect(pairPolicy('ja', 'zh')).toBeUndefined();
  });

  it('Release 1 pairs are listed with one model each and stay pending human review', () => {
    for (const [s, t] of [['en', 'fr'], ['fr', 'en'], ['en', 'es'], ['es', 'en'], ['en', 'de'], ['de', 'en'],
      ['en', 'pt'], ['pt', 'en'], ['en', 'ja'], ['ja', 'en'], ['en', 'zh'], ['zh', 'en']]) {
      const p = pairPolicy(s, t);
      expect(p, `${s}->${t}`).toBeDefined();
      expect(p!.validation_status).toBe('PENDING_HUMAN_REVIEW');
      expect(p!.candidates).toHaveLength(1);
    }
    expect(PAIR_POLICIES.every(p => p.validation_status !== 'VALIDATED')).toBe(true);
  });
});

describe('orchestrator', () => {
  it('unvalidated pairs are refused unless explicitly allowed for local development', async () => {
    process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'false';
    await expect(orch.createTranslation(P, { source_text: 'Hello', source_locale: 'en', target_locale: 'ar' }))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });
  });

  it('unsupported pair → clear error, never a fabricated translation', async () => {
    // fr->de: both languages are supported, the pair is not (no pivoting through English).
    await expect(orch.createTranslation(P, { source_text: 'Bonjour à tous', source_locale: 'fr', target_locale: 'de' }))
      .rejects.toMatchObject({ code: 'UNSUPPORTED_LANGUAGE_PAIR' });
    expect(svc.translate).not.toHaveBeenCalled();
  });

  it('completes asynchronously, labels output machine-generated, keeps the original, preserves tokens', async () => {
    const { status, job } = await orch.createTranslation(P, { source_text: 'Meet @ana at https://z.io.', source_locale: 'en', target_locale: 'ar' });
    expect(status).toBe(202);
    const done = await settle(job.job_id);
    expect(done.status).toBe('COMPLETED');
    expect(done.result).toContain('@ana');
    expect(done.result).toContain('https://z.io');
    expect(done.original).toBe('Meet @ana at https://z.io.');
    expect(done.machine_generated).toBe(true);
    expect(done.warnings).toContain('PAIR_NOT_VALIDATED');
    expect(done.protection_mode).toBe('placeholder');
  });

  it('falls back to segment protection when the model drops a marker', async () => {
    svc.translate.mockImplementationOnce(async ({ segments }: any) => ({ revision: 'abc', device: 'cpu', latency_ms: 1, translations: segments.map(() => 'lost it') }));
    const { job } = await orch.createTranslation(P, { source_text: 'Hello @ana today', source_locale: 'en', target_locale: 'ar' });
    const done = await settle(job.job_id);
    expect(done.status).toBe('COMPLETED');
    expect(done.protection_mode).toBe('segment');
    expect(done.result).toContain('@ana');
    expect(done.warnings).toContain('SEGMENT_PROTECTION_USED');
  });

  it('even when the model mangles every segment, money amounts survive (segment fallback re-inserts spans)', async () => {
    svc.translate.mockImplementation(async ({ segments }: any) => ({ revision: 'abc', device: 'cpu', latency_ms: 1, translations: segments.map(() => 'garbage') }));
    const { job } = await orch.createTranslation(P, { source_text: 'Price 5 USD', source_locale: 'en', target_locale: 'ar' });
    const done = await settle(job.job_id);
    expect(done.status).toBe('COMPLETED');
    expect(done.result).toContain('5 USD');          // amount never translated or converted
    expect(done.protection_mode).toBe('segment');
  });

  it('low-confidence detection asks for confirmation instead of guessing', async () => {
    svc.detect.mockResolvedValue({ language: 'en', confidence: 0.4, candidates: [{ language: 'en', confidence: 0.4 }], method: 'lingua' });
    await expect(orch.createTranslation(P, { source_text: 'ok', target_locale: 'ar' }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED', fields: { source_locale: 'confirmation_required' } });
  });

  it('blocked content never reaches the model and leaves evidence without the text', async () => {
    await expect(orch.createTranslation(P, { source_text: 'my key AKIAABCDEFGHIJKLMNOP', source_locale: 'en', target_locale: 'ar' }))
      .rejects.toMatchObject({ code: 'CONTENT_BLOCKED' });
    expect(svc.translate).not.toHaveBeenCalled();
    const ev = listMemoryEvidence({ type: 'translation.failed' });
    expect(JSON.stringify(ev)).not.toContain('AKIA');
  });

  it('results are user-bound: another user or workspace gets 404', async () => {
    const { job } = await orch.createTranslation(P, { source_text: 'Hello', source_locale: 'en', target_locale: 'ar' });
    await settle(job.job_id);
    expect(() => orch.getTranslation(P2, job.job_id)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
    expect(() => orch.getTranslation(OTHER_WS, job.job_id)).toThrow(expect.objectContaining({ code: 'NOT_FOUND' }));
  });

  it('cancel stops the job, releases quota, and a late result is discarded', async () => {
    let release!: () => void;
    svc.translate.mockImplementation(() => new Promise(r => { release = () => r({ revision: 'abc', device: 'cpu', latency_ms: 1, translations: ['late'] }); }));
    const { job } = await orch.createTranslation(P, { source_text: 'Hello', source_locale: 'en', target_locale: 'ar' });
    await new Promise(r => setTimeout(r, 5));
    const c = await orch.cancelTranslation(P, job.job_id);
    expect(c.status).toBe('CANCELED');
    release();
    await new Promise(r => setTimeout(r, 5));
    const j = orch.getTranslation(P, job.job_id);
    expect(j.status).toBe('CANCELED');
    expect(j.result).toBeNull();
    expect((await quota.usage('w1')).reserved).toBe(0);
  });

  it('quota: reservation is enforced before any model call', async () => {
    process.env.TRANSLATION_MONTHLY_CHAR_QUOTA = '10';
    await expect(orch.createTranslation(P, { source_text: 'Hello there friend', source_locale: 'en', target_locale: 'ar' }))
      .rejects.toMatchObject({ code: 'QUOTA_EXCEEDED' });
    expect(svc.translate).not.toHaveBeenCalled();
  });

  it('identical request by the same user is deduplicated (200, same job)', async () => {
    const a = await orch.createTranslation(P, { source_text: 'Hello', source_locale: 'en', target_locale: 'ar' });
    await settle(a.job.job_id);
    const b = await orch.createTranslation(P, { source_text: 'Hello', source_locale: 'en', target_locale: 'ar' });
    expect(b.status).toBe(200);
    expect(b.job.job_id).toBe(a.job.job_id);
    const c = await orch.createTranslation(P2, { source_text: 'Hello', source_locale: 'en', target_locale: 'ar' });
    expect(c.job.job_id).not.toBe(a.job.job_id);   // no cross-user sharing
  });
});

describe('variants & glossary governance (T04)', () => {
  it('variant is a review-required draft; edits bump revision and clear approval', async () => {
    const { job } = await orch.createTranslation(P, { source_text: 'Hello', source_locale: 'en', target_locale: 'ar', content_class: 'financial' });
    await settle(job.job_id);
    const v = await createVariant(P, job.job_id, {});
    expect(v).toMatchObject({ status: 'MACHINE_DRAFT', review_required: true, qualified_reviewer_required: true, revision: 1, approval_id: null });
    const e = await editVariant(P, v.variant_id, 'نص معدل', 1);
    expect(e).toMatchObject({ status: 'HUMAN_EDITED', revision: 2, approval_id: null });
    await expect(editVariant(P, v.variant_id, 'x', 1)).rejects.toMatchObject({ code: 'VERSION_CONFLICT' });
  });

  it('viewers cannot create variants', async () => {
    const viewer = { ...P, role: 'VIEWER' };
    const { job } = await orch.createTranslation(viewer, { source_text: 'Hello', source_locale: 'en', target_locale: 'ar' });
    await settle(job.job_id, viewer);
    await expect(createVariant(viewer, job.job_id, {})).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('glossary: proposer cannot approve their own entry', () => {
    const owner = { ...P, role: 'WORKSPACE_OWNER' };
    const e = proposeEntry(owner, { source_term: 'ZoikoVertex', do_not_translate: true });
    expect(() => decideEntry(owner, e.entry_id, 'APPROVED')).toThrow(expect.objectContaining({ code: 'FORBIDDEN' }));
    const other = { ...owner, userId: 'u9', role: 'BRAND_REVIEWER' };
    expect(decideEntry(other, e.entry_id, 'APPROVED').status).toBe('APPROVED');
  });
});
