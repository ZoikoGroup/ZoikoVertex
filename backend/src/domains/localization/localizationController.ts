import type { Response } from 'express';
import type { AuthRequest } from '../../shared/authMiddleware';
import { ApiError } from '../../shared/i18nfx/errors';
import { featureSnapshot, isFeatureEnabled } from '../../shared/i18nfx/features';
import { principalOf, requirePermission } from '../../shared/i18nfx/permissions';
import { validateIdempotencyKey, withIdempotency } from '../../shared/i18nfx/idempotency';
import { enabledUiLocales, FORMAT_LOCALES, UI_LOCALES, unreviewedPreviewAllowed } from './locales';
import { getPreferences, patchPreferences } from './preferences';
import { cancelTranslation, createTranslation, getTranslation, translationCapabilities } from './translation/orchestrator';
import { createVariant, editVariant, listVariants, submitVariantForReview, syncVariantReview } from './translation/variants';
import { agentTranslate } from './translation/agentTool';
import { decideEntry, listGlossary, proposeEntry } from './translation/glossary';
import { displayCurrencyCatalog } from '../fx/fxService';
import * as quota from './translation/quota';
import { AGENT_TOOL_SCHEMAS } from '../../shared/i18nfx/agentToolSchemas';

function requireFeature(f: 'I18N_PREFERENCES' | 'TRANSLATION') {
  if (!isFeatureEnabled(f)) throw new ApiError('FEATURE_DISABLED', 'This capability is not enabled');
}

/** GET /api/v1/global/capabilities — what this user may use right now. No secrets. */
export async function getCapabilities(req: AuthRequest, res: Response) {
  principalOf(req);
  const flags = featureSnapshot();
  res.json({
    success: true,
    data: {
      features: flags,
      ui_locales: UI_LOCALES.map(l => ({ ...l, enabled: enabledUiLocales().some(e => e.tag === l.tag) })),
      unreviewed_preview: unreviewedPreviewAllowed(),
      format_locales: FORMAT_LOCALES,
      translation: flags.TRANSLATION ? await translationCapabilities() : null,
      currencies: flags.FX ? await displayCurrencyCatalog() : null,
    },
  });
}

export async function getMyPreferences(req: AuthRequest, res: Response) {
  requireFeature('I18N_PREFERENCES');
  const p = principalOf(req);
  const out = await getPreferences(p);
  res.setHeader('ETag', `"${out.version}"`);
  res.json({ success: true, data: out });
}

export async function patchMyPreferences(req: AuthRequest, res: Response) {
  requireFeature('I18N_PREFERENCES');
  const p = principalOf(req);
  requirePermission(p, 'global.preference.write');
  const body = req.body;
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError('MALFORMED_REQUEST', 'JSON object body required');
  const header = req.header('if-match');
  let version: number | null = null;
  if (header !== undefined && header !== '') {
    const m = /^(?:W\/)?"(\d+)"$/.exec(header.trim()) ?? /^(\d+)$/.exec(header.trim());
    if (!m) throw new ApiError('MALFORMED_REQUEST', 'Invalid If-Match version header', { fields: { 'If-Match': 'invalid' } });
    version = Number(m[1]);
  } else if (Number.isInteger(body.version)) {
    version = body.version as number;
  }
  const out = await patchPreferences(p, body, version);
  res.setHeader('ETag', `"${out.version}"`);
  res.json({ success: true, data: out });
}

export async function postTranslation(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  requirePermission(p, 'translation.request');
  const body = req.body ?? {};
  if (typeof body !== 'object' || Array.isArray(body)) throw new ApiError('MALFORMED_REQUEST', 'JSON object body required');
  const key = validateIdempotencyKey(req.header('idempotency-key') ?? undefined);
  const out = await withIdempotency({ workspaceId: p.workspaceId, userId: p.userId, route: 'POST /translations' }, key, body, async () => {
    const r = await createTranslation(p, body);
    return { status: r.status, body: { success: true, data: r.job } };
  });
  if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(out.status).json(out.body);
}

export async function getTranslationJob(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: getTranslation(p, String(req.params.id)) });
}

export async function deleteTranslationJob(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  res.json({ success: true, data: await cancelTranslation(p, String(req.params.id)) });
}

export async function postVariant(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  requirePermission(p, 'translation.variant.create');
  const key = validateIdempotencyKey(req.header('idempotency-key') ?? undefined);
  const body = (req.body && typeof req.body === 'object') ? req.body : {};
  const out = await withIdempotency({ workspaceId: p.workspaceId, userId: p.userId, route: `POST /translations/${req.params.id}/variants` }, key, body, async () => ({
    status: 201,
    body: { success: true, data: await createVariant(p, String(req.params.id), body) },
  }));
  if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(out.status).json(out.body);
}

export async function patchVariant(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  res.json({ success: true, data: await editVariant(p, String(req.params.variantId), req.body?.text, req.body?.revision) });
}

/** Read-only (spec §14: GET never mutates). */
export async function getVariants(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  requirePermission(p, 'translation.variant.view');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: await listVariants(p) });
}

/** Picks up Review Queue decisions for drafts awaiting review, then returns the list. */
export async function postSyncVariantReviews(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  requirePermission(p, 'translation.variant.view');
  await Promise.all((await listVariants(p)).filter(v => v.status === 'REVIEW_PENDING').map(v => syncVariantReview(p, v.variant_id).catch(() => null)));
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: await listVariants(p) });
}

export async function postVariantReview(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  res.json({ success: true, data: await submitVariantForReview(p, String(req.params.variantId), req.body?.revision) });
}

export async function postAgentTranslate(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  requirePermission(p, 'translation.agent.invoke');
  requirePermission(p, 'translation.request');
  requirePermission(p, 'translation.variant.create');
  const body = req.body ?? {};
  if (typeof body !== 'object' || Array.isArray(body)) throw new ApiError('MALFORMED_REQUEST', 'JSON object body required');
  const key = validateIdempotencyKey(req.header('idempotency-key') ?? undefined);
  const out = await withIdempotency({ workspaceId: p.workspaceId, userId: p.userId, route: `POST /agents/${req.params.id}/tools/translate` }, key, body, async () => {
    const r = await agentTranslate(p, String(req.params.id), body);
    return { status: r.status, body: { success: true, data: { ...r.job, run_id: r.run_id, draft_status: r.draft_status } } };
  });
  if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(out.status).json(out.body);
}

export async function getGlossary(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  requirePermission(p, 'translation.glossary.view');
  res.json({ success: true, data: listGlossary(p) });
}

export async function postGlossaryEntry(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  res.status(201).json({ success: true, data: proposeEntry(p, req.body ?? {}) });
}

export async function postGlossaryDecision(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  const decision = req.body?.decision;
  if (decision !== 'APPROVED' && decision !== 'REJECTED') throw new ApiError('VALIDATION_FAILED', 'decision must be APPROVED or REJECTED', { fields: { decision: 'invalid' } });
  res.json({ success: true, data: decideEntry(p, String(req.params.entryId), decision) });
}

/** GET /api/v1/translations/quota — this workspace's monthly character usage (no text). */
export async function getTranslationQuota(req: AuthRequest, res: Response) {
  requireFeature('TRANSLATION');
  const p = principalOf(req);
  requirePermission(p, 'translation.request');
  const u = await quota.usage(p.workspaceId).catch(() => {
    throw new ApiError('PROVIDER_UNAVAILABLE', 'Quota information is temporarily unavailable', { retryable: true });
  });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: { ...u, remaining: Math.max(0, u.limit - u.committed - u.reserved), unit: 'unicode_code_points' } });
}

/**
 * GET /api/v1/agent-tools/schemas — typed input/output schemas of the governed
 * agent tools whose feature is enabled (spec §08). Read-only; no data.
 */
export async function getAgentToolSchemas(req: AuthRequest, res: Response) {
  principalOf(req);
  const tools = [
    ...(isFeatureEnabled('TRANSLATION') ? [AGENT_TOOL_SCHEMAS.translate] : []),
    ...(isFeatureEnabled('FX') ? [AGENT_TOOL_SCHEMAS.convert_currency] : []),
  ];
  if (!tools.length) throw new ApiError('FEATURE_DISABLED', 'No agent tools are enabled');
  res.json({ success: true, data: { tools } });
}
