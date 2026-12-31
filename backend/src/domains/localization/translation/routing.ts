/**
 * Model routing policy (spec §07; prompt Phase 4).
 *
 * Each language pair lists candidate models in preference order. The order is a
 * hypothesis until the Phase 10 benchmark + bilingual human review produce
 * evidence; pairs stay 'PENDING_HUMAN_REVIEW' until then and are NOT enabled
 * for users. Local development may opt in to unvalidated pairs with
 * TRANSLATION_ALLOW_UNVALIDATED_PAIRS=true (never in production); every such
 * result is labelled pair_validated=false.
 *
 * No model is assumed best for every language. A fallback is only used when
 * it is listed for the SAME pair and content class.
 */
export const ROUTING_POLICY_VERSION = 'routing-r1-draft-2026-12-24';

export type ContentClass = 'general' | 'marketing' | 'support' | 'financial' | 'legal' | 'health';
export type ValidationStatus = 'VALIDATED' | 'PENDING_HUMAN_REVIEW' | 'REJECTED';

export interface PairPolicy {
  source: string;   // ISO 639-1
  target: string;
  candidates: string[];      // model_ids, most preferred first
  content_classes: ContentClass[];
  validation_status: ValidationStatus;
  notes?: string;
}

/** Release 1 pairs (en <-> hi, ar, fr, es, de, pt, ja, zh). None is VALIDATED until benchmark + human review. */
export const PAIR_POLICIES: PairPolicy[] = [
  { source: 'en', target: 'hi', candidates: ['indictrans2-en-indic-dist-200m', 'opus-mt-en-hi', 'madlad400-3b-mt'], content_classes: ['general', 'marketing', 'support'], validation_status: 'PENDING_HUMAN_REVIEW', notes: 'IndicTrans2 preferred once installed (HF-gated). opus-mt-en-hi is the installed interim model: weak (FLORES n=200 BLEU 12.76, chrF++ 32.13, COMET-22 0.5757). MADLAD disabled on current hardware.' },
  { source: 'hi', target: 'en', candidates: ['indictrans2-indic-en-dist-200m', 'opus-mt-hi-en', 'madlad400-3b-mt'], content_classes: ['general', 'marketing', 'support'], validation_status: 'PENDING_HUMAN_REVIEW' },
  { source: 'en', target: 'ar', candidates: ['opus-mt-tc-big-en-ar', 'opus-mt-en-ar', 'madlad400-3b-mt'], content_classes: ['general', 'marketing', 'support'], validation_status: 'PENDING_HUMAN_REVIEW', notes: 'tc-big selected on FLORES-200 devtest n=200: BLEU 30.76 vs 24.77, chrF++ 58.72 vs 53.06 (paired bootstrap p<0.001); COMET-22 0.8665 vs 0.8458 (Δ+0.0206, 95% CI +0.0127..+0.0290); ~2.1x CPU latency. Human review pending.' },
  { source: 'ar', target: 'en', candidates: ['opus-mt-ar-en', 'madlad400-3b-mt'], content_classes: ['general', 'marketing', 'support'], validation_status: 'PENDING_HUMAN_REVIEW' },
  // Release 1 European / East Asian pairs (2026-12-24): one installed OPUS-MT model each, no fallback.
  // All PENDING_HUMAN_REVIEW: usable only in local development with TRANSLATION_ALLOW_UNVALIDATED_PAIRS.
  ...([
    ['en', 'fr', 'opus-mt-tc-big-en-fr', 'CC-BY-4.0, attribution required.'],
    ['fr', 'en', 'opus-mt-fr-en', undefined],
    ['en', 'es', 'opus-mt-tc-big-en-es', 'CC-BY-4.0, attribution required.'],
    ['es', 'en', 'opus-mt-es-en', undefined],
    ['en', 'de', 'opus-mt-en-de', 'CC-BY-4.0, attribution required.'],
    ['de', 'en', 'opus-mt-de-en', undefined],
    ['en', 'pt', 'opus-mt-tc-big-en-pt', 'Forced to Brazilian Portuguese (>>pob<<) for pt-BR.'],
    ['pt', 'en', 'opus-mt-ROMANCE-en', 'Multi-source Romance model; no dedicated pt->en OPUS-MT exists.'],
    ['en', 'ja', 'opus-tatoeba-en-ja', 'Weak model (card: Tatoeba BLEU 15.2, chrF 0.258). Needs full native review; a stronger commercially licensed en->ja model is an open dependency.'],
    ['ja', 'en', 'opus-mt-ja-en', undefined],
    ['en', 'zh', 'opus-mt-en-zh', 'Forced to Mandarin, Simplified script (>>cmn_Hans<<) for zh-Hans-CN.'],
    ['zh', 'en', 'opus-mt-zh-en', 'CC-BY-4.0, attribution required.'],
  ] as const).map(([source, target, model, notes]): PairPolicy => ({
    source, target, candidates: [model], content_classes: ['general', 'marketing', 'support'],
    validation_status: 'PENDING_HUMAN_REVIEW', ...(notes ? { notes } : {}),
  })),
];

/** Classes that always require a qualified human reviewer before any use beyond reading (spec §08 High). */
export const HIGH_RISK_CLASSES: ContentClass[] = ['financial', 'legal', 'health'];

export function unvalidatedPairsAllowed(): boolean {
  return process.env.TRANSLATION_ALLOW_UNVALIDATED_PAIRS === 'true' && process.env.NODE_ENV !== 'production';
}

export function pairPolicy(source: string, target: string): PairPolicy | undefined {
  return PAIR_POLICIES.find(p => p.source === source && p.target === target);
}

/**
 * Optional local-preview allowlist (e.g. "en-fr,en-es"). When set, an unvalidated pair is
 * usable only if listed, so preview can include some pending pairs and exclude others.
 * It can only narrow what TRANSLATION_ALLOW_UNVALIDATED_PAIRS allows, never widen it.
 */
export function previewPairAllowed(p: PairPolicy): boolean {
  const raw = process.env.TRANSLATION_PREVIEW_PAIRS;
  if (raw === undefined || raw.trim() === '') return true;
  return raw.split(',').map(s => s.trim()).includes(`${p.source}-${p.target}`);
}

export function pairUsable(p: PairPolicy): boolean {
  if (p.validation_status === 'VALIDATED') return true;
  return p.validation_status === 'PENDING_HUMAN_REVIEW' && unvalidatedPairsAllowed() && previewPairAllowed(p);
}

export interface ModelHealth {
  model_id: string;
  enabled: boolean;
  pairs: Array<[string, string]>;
}

/** Ordered list of models to try for this request; empty → unsupported. */
export function routeCandidates(policy: PairPolicy, contentClass: ContentClass, models: ModelHealth[]): string[] {
  if (!policy.content_classes.includes(contentClass) && !HIGH_RISK_CLASSES.includes(contentClass)) return [];
  return policy.candidates.filter(id => {
    const m = models.find(x => x.model_id === id);
    return !!m && m.enabled && m.pairs.some(([s, t]) => s === policy.source && t === policy.target);
  });
}
