/**
 * End-to-end against a REAL local translation-service (opt-in).
 * Skipped unless I18NFX_LIVE_SERVICE=1 and TRANSLATION_SERVICE_TOKEN are set.
 * Asserts only structural guarantees (completion, protected values preserved,
 * labels/metadata) — never the wording of the translation.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import * as orch from '../../domains/localization/translation/orchestrator';
import * as quota from '../../domains/localization/translation/quota';
import type { Principal } from '../../shared/i18nfx/permissions';

const live = process.env.I18NFX_LIVE_SERVICE === '1' && !!process.env.TRANSLATION_SERVICE_TOKEN;
const P: Principal = { userId: 'live-u', workspaceId: 'live-w', orgId: null, role: 'CREATOR', isSuperadmin: false };

async function settle(id: string) {
  for (let i = 0; i < 600; i++) {
    const j = orch.getTranslation(P, id);
    if (j.status !== 'PROCESSING') return j;
    await new Promise(r => setTimeout(r, 100));
  }
  throw new Error('timeout');
}

describe.skipIf(!live)('live translation-service (OPUS-MT)', () => {
  beforeEach(() => {
    orch.__resetJobsForTests(); orch.__resetCapabilityCacheForTests(); quota.__resetQuotaForTests();
    process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS = 'true';
  });

  const cases: Array<[string, string, string, string[]]> = [
    ['en', 'ar', 'Hi @priya, the {{first_name}} offer ends 2026-12-31. Details: https://zoiko.example/offer #Winter', ['@priya', '{{first_name}}', '2026-12-31', 'https://zoiko.example/offer', '#Winter']],
    ['en', 'ar', 'Email support@zoiko.example and quote order 48213 for a refund of $25.00.', ['support@zoiko.example', '48213', '$25.00']],
    ['ar', 'en', 'مرحبا @sara، يرجى زيارة https://zoiko.example/help قبل 2026-12-31.', ['@sara', 'https://zoiko.example/help', '2026-12-31']],
    ['en', 'ar', 'Launch day 🚀 call +971 4 555 0100, pay KWD 12.500 for {count, number} seats.', ['🚀', '+971 4 555 0100', 'KWD 12.500', '{count, number}']],
    ['en', 'hi', 'Hi @rahul, your ₹1,499 plan renews on 2026-12-31. Manage it at https://zoiko.example/billing 🙏', ['@rahul', '₹1,499', '2026-12-31', 'https://zoiko.example/billing', '🙏']],
    ['hi', 'en', 'नमस्ते @anita, कृपया +91 98765 43210 पर कॉल करें या support@zoiko.example पर लिखें।', ['@anita', '+91 98765 43210', 'support@zoiko.example']],
  ];
  const PRIMARY: Record<string, string> = { 'en-ar': 'opus-mt-tc-big-en-ar', 'ar-en': 'opus-mt-ar-en', 'en-hi': 'opus-mt-en-hi', 'hi-en': 'opus-mt-hi-en' };

  it.each(cases)('%s→%s preserves protected values', async (src, tgt, text, keep) => {
    const { job } = await orch.createTranslation(P, { source_text: text, source_locale: src, target_locale: tgt, purpose: 'personal_reading' });
    const done = await settle(job.job_id);
    // eslint-disable-next-line no-console
    console.log(`[live] ${src}->${tgt} mode=${done.protection_mode} model=${done.model_id}@${done.model_revision?.slice(0, 8)} ${done.latency_ms}ms\n  IN : ${text}\n  OUT: ${done.result}`);
    expect(done.status).toBe('COMPLETED');
    expect(done.model_id).toBe(PRIMARY[`${src}-${tgt}`]);   // routing picks the selected model per pair
    for (const k of keep) expect(done.result).toContain(k);
    expect(done.warnings.some(w => w.startsWith('INVENTED_VALUE'))).toBe(false);
    expect(done.machine_generated).toBe(true);
    expect(done.pair_validated).toBe(false);
    expect(done.warnings).toContain('PAIR_NOT_VALIDATED');
  }, 120_000);

  it('detects language via the service', async () => {
    const { job } = await orch.createTranslation(P, { source_text: 'Thank you for your patience, we will reply soon.', source_locale: 'auto', target_locale: 'ar' });
    expect(job.source_locale).toBe('en');
    expect(job.source_locale_mode).toBe('detected');
    await settle(job.job_id);
  }, 120_000);

  it('detects Hindi via the service', async () => {
    const { job } = await orch.createTranslation(P, { source_text: 'आपके धैर्य के लिए धन्यवाद, हम जल्द ही उत्तर देंगे।', source_locale: 'auto', target_locale: 'en' });
    expect(job.source_locale).toBe('hi');
    await settle(job.job_id);
  }, 120_000);
});
