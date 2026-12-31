/**
 * Translation orchestrator (spec §06–§08; prompt Phases 4–5).
 *
 * Request flow:
 *   validate → classify (DLP) → detect / confirm source → route (pair policy +
 *   model health) → reserve quota → job (202) → protect → translate →
 *   validate tokens → (fallback strategy) → result (session-bound, 15 min TTL)
 *   → commit quota → evidence.
 *
 * Results are machine-generated drafts. Nothing here publishes, sends, or
 * edits a source object; persisting a result is a separate, explicit
 * POST /translations/:id/variants that creates a draft requiring review.
 */
import { createHash, randomUUID } from 'crypto';
import { ApiError } from '../../../shared/i18nfx/errors';
import { emitEvidence } from '../../../shared/i18nfx/evidence';
import type { Principal } from '../../../shared/i18nfx/permissions';
import { classifyForTranslation } from './dlp';
import {
  assembleSegments, decodePlaceholders, encodePlaceholders, findProtectedSpans, planSegments,
  translatableRuns, verifyPreserved, findInventedValues, type ProtectedSpan, type TermRule,
} from './protection';
import { HIGH_RISK_CLASSES, pairPolicy, pairUsable, routeCandidates, ROUTING_POLICY_VERSION, type ContentClass } from './routing';
import { translationService, TranslationServiceError, type ServiceModel } from './client';
import * as quota from './quota';
import { activeGlossary } from './glossary';

export const PROTECTION_VERSION = 'protect-v1';
export const MAX_CODE_POINTS = 10_000;
export const MAX_UTF8_BYTES = 40 * 1024;
const RESULT_TTL_MS = 15 * 60 * 1000;
const DETECT_MIN_CONFIDENCE = 0.8;
const LANGS = ['en', 'hi', 'ar', 'fr', 'es', 'de', 'pt', 'ja', 'zh'];
const PURPOSES = ['personal_reading', 'draft_assist'] as const;
type Purpose = typeof PURPOSES[number];
const CLASSES: ContentClass[] = ['general', 'marketing', 'support', 'financial', 'legal', 'health'];

export type JobStatus = 'PROCESSING' | 'COMPLETED' | 'FAILED' | 'BLOCKED' | 'CANCELED';

export interface TranslationJob {
  job_id: string;
  workspace_id: string;
  actor_id: string;
  purpose: Purpose;
  content_class: ContentClass;
  risk_class: 'LOW' | 'MODERATE' | 'HIGH';
  source_locale: string;
  source_locale_mode: 'manual' | 'detected';
  detection?: { language: string | null; confidence: number | null; method: string };
  target_locale: string;
  source_hash: string;
  source_code_points: number;
  source_ref: { type: string; id: string; revision?: string; verified: false } | null;
  status: JobStatus;
  model_id: string | null;
  model_revision: string | null;
  routing_policy_version: string;
  protection_version: string;
  protection_mode: 'none' | 'placeholder' | 'segment' | 'mixed' | null;
  glossary_version: string;
  protected_spans: number;
  pair_validated: boolean;
  warnings: string[];
  error: { code: string; message: string } | null;
  created_at: string;
  completed_at: string | null;
  output_hash: string | null;
  latency_ms: number | null;
  device: string | null;
}

interface JobState {
  job: TranslationJob;
  source: string;           // held in memory only, for the TTL window
  result: string | null;
  expiresAt: number;
  abort: AbortController;
  dedupKey: string;
  /** Usage was committed (the model did process the text): never refunded afterwards. */
  committed?: boolean;
}

const jobs = new Map<string, JobState>();

// Settlement hooks: callers (the agent tool) can react once a job leaves
// PROCESSING. Listeners get a copy of the job, never the source or result text.
type SettleListener = (job: TranslationJob) => void | Promise<void>;
const settleListeners = new Map<string, SettleListener[]>();

function runListener(fn: SettleListener, job: TranslationJob) {
  void Promise.resolve().then(() => fn({ ...job })).catch(() => { /* listener errors never affect the job */ });
}

/** Run `fn` once the job is COMPLETED, FAILED, BLOCKED or CANCELED (immediately if it already is). */
export function onJobSettled(jobId: string, fn: SettleListener): boolean {
  const s = jobs.get(jobId);
  if (!s) return false;
  if (s.job.status !== 'PROCESSING') { runListener(fn, s.job); return true; }
  settleListeners.set(jobId, [...(settleListeners.get(jobId) ?? []), fn]);
  return true;
}

function notifySettled(job: TranslationJob) {
  const fns = settleListeners.get(job.job_id) ?? [];
  settleListeners.delete(job.job_id);
  for (const fn of fns) runListener(fn, job);
}
const dedup = new Map<string, string>();   // dedupKey → job_id

function sweep(now = Date.now()) {
  for (const [id, s] of jobs) {
    if (s.expiresAt <= now && s.job.status !== 'PROCESSING') {
      jobs.delete(id);
      if (dedup.get(s.dedupKey) === id) dedup.delete(s.dedupKey);
    }
  }
}

export function sha256(s: string) { return createHash('sha256').update(s, 'utf8').digest('hex'); }
function codePoints(s: string) { return Array.from(s).length; }

let capCache: { at: number; models: ServiceModel[] } | null = null;
async function serviceModels(): Promise<ServiceModel[]> {
  if (capCache && Date.now() - capCache.at < 30_000) return capCache.models;
  const { models } = await translationService.capabilities();
  capCache = { at: Date.now(), models };
  return models;
}
export function __resetCapabilityCacheForTests() { capCache = null; }

export async function translationCapabilities() {
  let models: ServiceModel[] = [];
  let serviceStatus: 'UP' | 'DOWN' = 'UP';
  try { models = await serviceModels(); } catch { serviceStatus = 'DOWN'; }
  return {
    service_status: serviceStatus,
    routing_policy_version: ROUTING_POLICY_VERSION,
    limits: { max_code_points: MAX_CODE_POINTS, max_utf8_bytes: MAX_UTF8_BYTES, file_uploads: false },
    pairs: (await import('./routing')).PAIR_POLICIES.map(p => ({
      source: p.source,
      target: p.target,
      validation_status: p.validation_status,
      enabled: pairUsable(p) && routeCandidates(p, 'general', models).length > 0,
      models: p.candidates.map(id => {
        const m = models.find(x => x.model_id === id);
        return { model_id: id, available: !!m?.enabled, revision: m?.revision ?? null, license: m?.license ?? null };
      }),
    })),
  };
}

function riskOf(purpose: Purpose, cls: ContentClass): TranslationJob['risk_class'] {
  if (HIGH_RISK_CLASSES.includes(cls)) return 'HIGH';
  if (purpose === 'draft_assist' || cls === 'marketing') return 'MODERATE';
  return 'LOW';
}

export interface CreateInput {
  source_text?: unknown;
  source_ref?: unknown;
  source_locale?: unknown;
  target_locale?: unknown;
  purpose?: unknown;
  content_class?: unknown;
}

export async function createTranslation(p: Principal, input: CreateInput): Promise<{ status: 200 | 202; job: TranslationJob }> {
  sweep();
  // ── Validate ───────────────────────────────────────────────────────────────
  const fields: Record<string, string> = {};
  const text = typeof input.source_text === 'string' ? input.source_text.normalize('NFC') : '';
  if (!text.trim()) fields.source_text = 'required';
  else if (codePoints(text) > MAX_CODE_POINTS) fields.source_text = `max_${MAX_CODE_POINTS}_code_points`;
  else if (Buffer.byteLength(text, 'utf8') > MAX_UTF8_BYTES) fields.source_text = 'max_40kb_utf8';
  else if (!/\p{L}/u.test(text)) fields.source_text = 'no_translatable_text';

  const purpose = (input.purpose ?? 'personal_reading') as Purpose;
  if (!PURPOSES.includes(purpose)) fields.purpose = 'unsupported';
  const contentClass = (input.content_class ?? 'general') as ContentClass;
  if (!CLASSES.includes(contentClass)) fields.content_class = 'unsupported';
  const target = input.target_locale;
  if (typeof target !== 'string' || !LANGS.includes(target)) fields.target_locale = 'unsupported';
  const srcIn = input.source_locale ?? 'auto';
  if (srcIn !== 'auto' && (typeof srcIn !== 'string' || !LANGS.includes(srcIn))) fields.source_locale = 'unsupported';

  let sourceRef: TranslationJob['source_ref'] = null;
  if (input.source_ref !== undefined && input.source_ref !== null) {
    const r = input.source_ref as Record<string, unknown>;
    if (typeof r !== 'object' || !['inbox_message', 'publish_draft', 'inbox_reply', 'agent'].includes(String(r.type)) || typeof r.id !== 'string' || r.id.length > 64) {
      fields.source_ref = 'invalid';
    } else {
      // R1 (local): the server does not yet re-read the source object, so the
      // reference is recorded as unverified metadata.
      sourceRef = { type: String(r.type), id: r.id, ...(typeof r.revision === 'string' ? { revision: r.revision.slice(0, 64) } : {}), verified: false };
    }
  }
  if (Object.keys(fields).length) throw new ApiError('VALIDATION_FAILED', 'Invalid translation request', { fields });

  // ── Classification gate: prohibited data never reaches a model ─────────────
  const dlp = classifyForTranslation(text);
  if (!dlp.allowed) {
    await emitEvidence({
      event_type: 'translation.failed', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
      object_type: 'translation_request', object_id: randomUUID(),
      metadata: { reason: dlp.reason, source_hash: sha256(text), blocked: true },
    });
    throw new ApiError('CONTENT_BLOCKED', 'This text contains data that cannot be sent for translation', { details: { reason: dlp.reason } });
  }

  // ── Source language: manual, or detected with confidence ───────────────────
  let source = srcIn as string;
  let detection: TranslationJob['detection'];
  if (srcIn === 'auto') {
    let d;
    try { d = await translationService.detect(text); }
    catch { throw new ApiError('PROVIDER_UNAVAILABLE', 'Language detection is unavailable; choose the source language manually'); }
    detection = { language: d.language, confidence: d.confidence, method: d.method };
    if (!d.language || (d.confidence ?? 0) < DETECT_MIN_CONFIDENCE || !LANGS.includes(d.language)) {
      throw new ApiError('VALIDATION_FAILED', 'Could not confidently detect the source language; please confirm it', {
        fields: { source_locale: 'confirmation_required' },
        details: { detected: d.language, confidence: d.confidence, candidates: d.candidates.slice(0, 3) },
      });
    }
    source = d.language;
  }
  if (source === target) throw new ApiError('VALIDATION_FAILED', 'Source and target languages are the same', { fields: { target_locale: 'same_as_source' } });

  // ── Route ──────────────────────────────────────────────────────────────────
  const policy = pairPolicy(source, target as string);
  if (!policy || policy.validation_status === 'REJECTED') {
    throw new ApiError('UNSUPPORTED_LANGUAGE_PAIR', `Translation ${source}→${target} is not supported`);
  }
  if (!pairUsable(policy)) {
    throw new ApiError('UNSUPPORTED_LANGUAGE_PAIR', `Translation ${source}→${target} is awaiting quality validation and is not enabled`, { details: { validation_status: policy.validation_status } });
  }
  let models: ServiceModel[];
  try { models = await serviceModels(); }
  catch { throw new ApiError('PROVIDER_UNAVAILABLE', 'The translation service is unavailable'); }
  const candidates = routeCandidates(policy, contentClass, models);
  if (!candidates.length) throw new ApiError('PROVIDER_UNAVAILABLE', `No validated model is currently available for ${source}→${target}`);

  const glossary = activeGlossary(p.workspaceId, source, target as string);
  const sourceHash = sha256(text);
  const dedupKey = sha256([p.workspaceId, p.userId, sourceHash, source, target, purpose, contentClass, candidates.join('>'), glossary.version, ROUTING_POLICY_VERSION, PROTECTION_VERSION].join('|'));
  const prior = dedup.get(dedupKey);
  const priorState = prior ? jobs.get(prior) : undefined;
  if (priorState && priorState.job.status === 'COMPLETED' && priorState.expiresAt > Date.now()) {
    return { status: 200, job: { ...priorState.job } };
  }

  // ── Quota (reserve now; commit actual on success; release on failure/cancel) ─
  const jobId = randomUUID();
  await quota.reserve(p.workspaceId, jobId, codePoints(text));

  const job: TranslationJob = {
    job_id: jobId, workspace_id: p.workspaceId, actor_id: p.userId, purpose, content_class: contentClass,
    risk_class: riskOf(purpose, contentClass), source_locale: source, source_locale_mode: srcIn === 'auto' ? 'detected' : 'manual',
    ...(detection ? { detection } : {}), target_locale: target as string, source_hash: sourceHash,
    source_code_points: codePoints(text), source_ref: sourceRef, status: 'PROCESSING', model_id: null, model_revision: null,
    routing_policy_version: ROUTING_POLICY_VERSION, protection_version: PROTECTION_VERSION, protection_mode: null,
    glossary_version: glossary.version, protected_spans: 0, pair_validated: policy.validation_status === 'VALIDATED',
    warnings: [], error: null, created_at: new Date().toISOString(), completed_at: null, output_hash: null, latency_ms: null, device: null,
  };
  if (!job.pair_validated) job.warnings.push('PAIR_NOT_VALIDATED');
  if (dlp.findings.length) job.warnings.push('CONTAINS_PERSONAL_DATA');
  if (job.risk_class === 'HIGH') job.warnings.push('HIGH_RISK_CONTENT_REQUIRES_QUALIFIED_REVIEW');

  const state: JobState = { job, source: text, result: null, expiresAt: Date.now() + RESULT_TTL_MS, abort: new AbortController(), dedupKey };
  jobs.set(jobId, state);
  dedup.set(dedupKey, jobId);

  // Not audited, not run: if the request cannot be recorded, undo the reservation and the job.
  try {
    await emitEvidence({
      event_type: 'translation.requested', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role,
      object_type: 'translation_job', object_id: jobId,
      metadata: { source_locale: source, target_locale: target as string, purpose, content_class: contentClass, risk_class: job.risk_class, source_hash: sourceHash, glossary_version: glossary.version, routing_policy_version: ROUTING_POLICY_VERSION, dlp_findings: dlp.findings.join(',') || null },
    });
  } catch (err) {
    jobs.delete(jobId);
    if (dedup.get(dedupKey) === jobId) dedup.delete(dedupKey);
    await quota.release(p.workspaceId, jobId).catch(() => undefined);
    throw err;
  }

  void runJob(state, candidates, glossary.entries.map(e => ({ term: e.source_term, replacement: e.do_not_translate ? undefined : e.target_term ?? undefined })))
    .catch(err => abandonJob(state, err))
    .catch(() => undefined);
  return { status: 202, job: { ...job } };
}

/**
 * translation-service request limits (app/config.py defaults: 64 segments,
 * 1,200 chars per segment, 12,000 chars per request). The orchestrator stays
 * below them with a margin for placeholder tokens, so a long text is split
 * into several requests instead of being refused as "unsupported".
 */
export const SERVICE_MAX_SEGMENTS = 64;
export const MODEL_SEGMENT_CHARS = 1000;
export const SERVICE_MAX_REQUEST_CHARS = 10_000;

/** Splits a piece longer than `max` UTF-16 units at the last whitespace before the limit (hard split if none). */
function capPiece(piece: { text: string; sep: string }, max: number): Array<{ text: string; sep: string }> {
  const out: Array<{ text: string; sep: string }> = [];
  let rest = piece.text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(' ', max);
    if (cut <= 0) cut = rest.lastIndexOf('\n', max);
    if (cut <= 0) {
      // No whitespace: hard split, without cutting a surrogate pair in half.
      cut = max;
      const c = rest.charCodeAt(cut - 1);
      if (c >= 0xd800 && c <= 0xdbff) cut -= 1;
      out.push({ text: rest.slice(0, cut), sep: '' });
      rest = rest.slice(cut);
    } else {
      out.push({ text: rest.slice(0, cut), sep: rest[cut] });
      rest = rest.slice(cut + 1);
    }
  }
  out.push({ text: rest, sep: piece.sep });
  return out;
}

/** Sentence-level split for model context limits; separators kept so layout survives. */
export function splitForModel(text: string, maxPiece = MODEL_SEGMENT_CHARS): Array<{ text: string; sep: string }> {
  return splitSentences(text).flatMap(p => (p.text.length > maxPiece ? capPiece(p, maxPiece) : [p]));
}

/** Sends segments in as many requests as the service limits require, in order. */
async function translateBatched(req: { source_lang: string; target_lang: string; segments: string[]; model_id: string }, signal: AbortSignal) {
  const translations: string[] = [];
  let revision = ''; let device = ''; let latency = 0;
  let i = 0;
  while (i < req.segments.length) {
    const batch: string[] = [];
    let chars = 0;
    while (i < req.segments.length && batch.length < SERVICE_MAX_SEGMENTS && (batch.length === 0 || chars + req.segments[i].length <= SERVICE_MAX_REQUEST_CHARS)) {
      chars += req.segments[i].length; batch.push(req.segments[i]); i++;
    }
    const r = await translationService.translate({ ...req, segments: batch }, signal);
    if (r.translations.length !== batch.length) throw new TranslationServiceError('Segment count mismatch', 'REJECTED');
    translations.push(...r.translations);
    revision = revision || r.revision; device = device || r.device; latency += r.latency_ms;
  }
  return { translations, revision, device, latency_ms: latency };
}

function splitSentences(text: string): Array<{ text: string; sep: string }> {
  // Single-pass linear scanner (avoids quadratic regex backtracking on long punctuation runs).
  const out: Array<{ text: string; sep: string }> = [];
  const TERM = '.!?。！？।؟';
  const isWs = (ch: string) => ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n';
  let i = 0;
  let start = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\n') {
      let j = i;
      while (j < text.length && text[j] === '\n') j++;
      let k = j;
      while (k < text.length && isWs(text[k])) k++;
      out.push({ text: text.slice(start, j), sep: text.slice(j, k) });
      i = start = k;
    } else if (TERM.includes(ch)) {
      let j = i + 1;
      while (j < text.length && TERM.includes(text[j])) j++;
      if (j < text.length && isWs(text[j])) {
        let k = j;
        while (k < text.length && isWs(text[k])) k++;
        out.push({ text: text.slice(start, j), sep: text.slice(j, k) });
        i = start = k;
      } else {
        i = j;
      }
    } else {
      i++;
    }
  }
  if (start < text.length) out.push({ text: text.slice(start), sep: '' });
  return out;
}

async function translateWith(modelId: string, source: string, target: string, sentences: Array<{ text: string; sep: string }>, rules: TermRule[], signal: AbortSignal) {
  const plans = sentences.map(s => {
    const lead = s.text.match(/^\s*/)![0];
    const trail = s.text.match(/\s*$/)![0];
    const core = s.text.trim();
    const spans = core ? findProtectedSpans(core, rules) : [];
    return { lead, trail, core, sep: s.sep, spans };
  });
  const toModel = plans.map((pl, i) => ({ i, text: pl.spans.length ? encodePlaceholders(pl.core, pl.spans).text : pl.core }))
    .filter(x => /\p{L}/u.test(x.text));

  let revision = '';
  let device = '';
  let latency = 0;
  const outputs: string[] = plans.map(pl => pl.core);   // non-letter sentences pass through
  if (toModel.length) {
    const r = await translateBatched({ source_lang: source, target_lang: target, segments: toModel.map(x => x.text), model_id: modelId }, signal);
    if (r.translations.length !== toModel.length) throw new TranslationServiceError('Segment count mismatch', 'REJECTED');
    revision = r.revision; device = r.device; latency += r.latency_ms;
    toModel.forEach((x, k) => { outputs[x.i] = r.translations[k]; });
  }

  // Validate placeholders; collect sentences that need the segment strategy.
  let usedPlaceholder = false;
  let usedSegment = false;
  const retry: number[] = [];
  plans.forEach((pl, i) => {
    if (!pl.spans.length) return;
    const d = decodePlaceholders(outputs[i], pl.spans);
    if (d.ok) { outputs[i] = d.text; usedPlaceholder = true; } else retry.push(i);
  });
  if (retry.length) {
    usedSegment = true;
    const segPlans = retry.map(i => ({ i, plan: planSegments(plans[i].core, plans[i].spans) }));
    const runs = segPlans.flatMap(sp => translatableRuns(sp.plan));
    let translatedRuns: string[] = [];
    if (runs.length) {
      const r = await translateBatched({ source_lang: source, target_lang: target, segments: runs, model_id: modelId }, signal);
      if (r.translations.length !== runs.length) throw new TranslationServiceError('Segment count mismatch', 'REJECTED');
      translatedRuns = r.translations; latency += r.latency_ms; revision = revision || r.revision; device = device || r.device;
    }
    let k = 0;
    for (const sp of segPlans) {
      const n = translatableRuns(sp.plan).length;
      outputs[sp.i] = assembleSegments(sp.plan, translatedRuns.slice(k, k + n));
      k += n;
    }
  }

  const allSpans: ProtectedSpan[] = plans.flatMap(pl => pl.spans);
  const text = plans.map((pl, i) => pl.lead + outputs[i] + pl.trail + pl.sep).join('');
  const check = verifyPreserved(text, allSpans);
  const mode: TranslationJob['protection_mode'] = !allSpans.length ? 'none' : usedPlaceholder && usedSegment ? 'mixed' : usedSegment ? 'segment' : 'placeholder';
  return { text, revision, device, latency, check, mode, spanCount: allSpans.length, usedSegment };
}

async function runJob(state: JobState, candidates: string[], rules: TermRule[]) {
  const { job } = state;
  const started = Date.now();
  const sentences = splitForModel(state.source);
  let lastErr: TranslationServiceError | null = null;
  let success: { modelId: string; out: Awaited<ReturnType<typeof translateWith>> } | null = null;

  // Each candidate only translates and validates; nothing is recorded here, so
  // a recording failure can never be mistaken for a model failure.
  for (const modelId of candidates) {
    if (job.status !== 'PROCESSING') return;   // canceled meanwhile
    try {
      const out = await translateWith(modelId, job.source_locale, job.target_locale, sentences, rules, state.abort.signal);
      if (job.status !== 'PROCESSING') return;  // late result from a canceled job is discarded
      if (!out.check.ok) {
        // Never return output with lost protected values (spec: 100% preservation).
        lastErr = new TranslationServiceError('Protected values were not preserved', 'REJECTED');
        job.warnings.push(`PROTECTION_FAILED_${modelId}`);
        continue;
      }
      // The model must not introduce links, emails, amounts or phone numbers that were not in the source.
      const invented = findInventedValues(state.source, out.text);
      if (invented.fatal.length) {
        lastErr = new TranslationServiceError('Output contained values not present in the source', 'REJECTED');
        job.warnings.push(`INVENTED_VALUE_${modelId}`);
        continue;
      }
      if (invented.warn.length) job.warnings.push('UNEXPECTED_NUMBER_IN_OUTPUT');
      success = { modelId, out };
      break;
    } catch (err) {
      if (job.status !== 'PROCESSING') return;
      lastErr = err instanceof TranslationServiceError ? err : new TranslationServiceError('Unexpected failure', 'UNAVAILABLE');
      // Only availability failures may move to the next validated candidate;
      // unsupported/invalid content never falls back.
      if (lastErr.kind === 'UNSUPPORTED') break;
    }
  }

  if (job.status !== 'PROCESSING') return;
  if (success) {
    const { modelId, out } = success;
    if (candidates[0] !== modelId) job.warnings.push('FALLBACK_MODEL_USED');
    if (out.usedSegment) job.warnings.push('SEGMENT_PROTECTION_USED');
    const completedAt = new Date().toISOString();
    const outputHash = sha256(out.text);
    const latency = Date.now() - started;
    // Record first (usage, then evidence); only then make the result visible.
    // If either fails, the caller of runJob fails the job (abandonJob).
    await quota.commit(job.workspace_id, job.job_id, job.source_code_points);
    state.committed = true;
    await emitEvidence({
      event_type: 'translation.completed', workspace_id: job.workspace_id, actor_id: job.actor_id,
      object_type: 'translation_job', object_id: job.job_id,
      metadata: { model_id: modelId, model_revision: out.revision, source_hash: job.source_hash, output_hash: outputHash, protection_mode: out.mode, protected_spans: out.spanCount, pair_validated: job.pair_validated, latency_ms: latency },
    });
    if (job.status !== 'PROCESSING') return;   // canceled while recording
    state.result = out.text;
    Object.assign(job, {
      status: 'COMPLETED', model_id: modelId, model_revision: out.revision, protection_mode: out.mode,
      protected_spans: out.spanCount, completed_at: completedAt, output_hash: outputHash,
      latency_ms: latency, device: out.device,
    });
    state.expiresAt = Date.now() + RESULT_TTL_MS;
    notifySettled(job);
    return;
  }

  await quota.release(job.workspace_id, job.job_id);
  const code = lastErr?.kind === 'UNSUPPORTED' ? 'UNSUPPORTED_LANGUAGE_PAIR' : (lastErr?.message === 'Protected values were not preserved' || lastErr?.message === 'Output contained values not present in the source') ? 'VALIDATION_FAILED' : 'PROVIDER_UNAVAILABLE';
  Object.assign(job, { status: 'FAILED', error: { code, message: lastErr?.message ?? 'Translation failed' }, completed_at: new Date().toISOString(), latency_ms: Date.now() - started });
  await emitEvidence({
    event_type: 'translation.failed', workspace_id: job.workspace_id, actor_id: job.actor_id,
    object_type: 'translation_job', object_id: job.job_id, metadata: { code, source_hash: job.source_hash },
  });
  notifySettled(job);
}

/**
 * runJob runs detached (the HTTP request has already returned 202), so any
 * failure inside it (usage ledger, evidence store, a listener) must end here:
 * an unhandled rejection would terminate the process. The job fails closed,
 * its reserved quota is released and its source text is dropped.
 */
async function abandonJob(state: JobState, err: unknown): Promise<void> {
  const { job } = state;
  console.error('[translation] job failed internally', { job_id: job.job_id, error: err instanceof Error ? err.name : typeof err });
  state.source = '';
  if (job.status === 'PROCESSING') {
    state.result = null;
    Object.assign(job, { status: 'FAILED', error: { code: 'PROVIDER_UNAVAILABLE', message: 'The translation could not be recorded' }, completed_at: new Date().toISOString() });
    if (!state.committed) await quota.release(job.workspace_id, job.job_id).catch(() => undefined);
    await emitEvidence({
      event_type: 'translation.failed', workspace_id: job.workspace_id, actor_id: job.actor_id,
      object_type: 'translation_job', object_id: job.job_id, metadata: { code: 'INTERNAL_RECORDING_FAILURE', source_hash: job.source_hash },
    }).catch(() => undefined);
  }
  try { notifySettled(job); } catch { /* listeners must not take the process down */ }
}

function ownJob(p: Principal, jobId: string): JobState {
  sweep();
  const s = jobs.get(jobId);
  // Session/user-bound: other users — even in the same workspace — see 404.
  if (!s || s.job.workspace_id !== p.workspaceId || s.job.actor_id !== p.userId) throw new ApiError('NOT_FOUND', 'Translation not found');
  return s;
}

export function getTranslation(p: Principal, jobId: string) {
  const s = ownJob(p, jobId);
  return { ...s.job, result: s.job.status === 'COMPLETED' ? s.result : null, original: s.source, machine_generated: true };
}

export async function cancelTranslation(p: Principal, jobId: string) {
  const s = ownJob(p, jobId);
  if (s.job.status !== 'PROCESSING') return { ...s.job };
  s.job.status = 'CANCELED';
  s.job.completed_at = new Date().toISOString();
  // Self-hosted model: no third-party charge, but compute may already have run.
  s.job.warnings.push('COMPUTE_MAY_HAVE_RUN');
  s.abort.abort();
  await quota.release(p.workspaceId, jobId);
  await emitEvidence({ event_type: 'translation.canceled', workspace_id: p.workspaceId, actor_id: p.userId, actor_role: p.role, object_type: 'translation_job', object_id: jobId, metadata: { source_hash: s.job.source_hash } });
  notifySettled(s.job);
  return { ...s.job };
}

/** Internal: used by the variants module to read a completed, owned result. */
export function completedResult(p: Principal, jobId: string): { job: TranslationJob; source: string; result: string } {
  const s = ownJob(p, jobId);
  if (s.job.status !== 'COMPLETED' || s.result === null) throw new ApiError('STALE', 'Only a completed translation can be saved as a draft');
  return { job: { ...s.job }, source: s.source, result: s.result };
}

export function __resetJobsForTests() { jobs.clear(); dedup.clear(); settleListeners.clear(); }
