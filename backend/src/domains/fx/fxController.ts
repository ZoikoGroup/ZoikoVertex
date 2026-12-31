import type { Response } from 'express';
import { displayRates } from './displayRates';
import type { AuthRequest } from '../../shared/authMiddleware';
import { agentConvertCurrency } from './agentConvertTool';
import { ApiError } from '../../shared/i18nfx/errors';
import { principalOf, requirePermission } from '../../shared/i18nfx/permissions';
import { validateIdempotencyKey, withIdempotency } from '../../shared/i18nfx/idempotency';
import { convert, currencyCatalog, defaultPolicy, listMyConversions, requireFxEnabled } from './fxService';
import { officialRates } from './officialRates';
import { fxStore } from './store';
import { dailyFreshness, freshUntil } from './freshness';

export async function getCurrencies(req: AuthRequest, res: Response) {
  requireFxEnabled();
  const p = principalOf(req);
  requirePermission(p, 'fx.convert');
  res.json({ success: true, data: currencyCatalog() });
}

/** Latest snapshot provenance for the calculator's "rate as of" badge. */
export async function getRateStatus(req: AuthRequest, res: Response) {
  requireFxEnabled();
  const p = principalOf(req);
  requirePermission(p, 'fx.convert');
  const policy = defaultPolicy();
  const src = policy.rate_source_order[0];
  const now = new Date();
  const batch = await fxStore().latestBatchOnOrBefore(src.provider, src.dataset, 'EUR', now.toISOString().slice(0, 10));
  const off = officialRates();
  // Finance-approved official rates in force; validation errors are logged, never shown.
  const official = {
    status: off.status,
    version: off.version,
    entries: off.entries.map(e => ({ id: e.id, base: e.base, quote: e.quote, rate: e.rate, source: e.source, reference: e.reference, purposes: e.purposes, effective_from: e.effective_from, expires_at: e.expires_at })),
  };
  res.json({
    success: true,
    data: { official_rates: official, ...(batch
      ? {
          available: true,
          provider: batch.provider,
          dataset: batch.dataset,
          rate_type: batch.rate_type,
          effective_date: batch.effective_date,
          retrieved_at: batch.retrieved_at,
          freshness: dailyFreshness(batch.effective_date, now),
          fresh_until: freshUntil(batch.effective_date).toISOString(),
          quarantined: batch.quotes.filter(q => q.status !== 'ACCEPTED').map(q => q.quote),
          missing: batch.missing_currencies,
          live_rates: false,
        }
      : { available: false, live_rates: false }) },
  });
}

export async function postConversion(req: AuthRequest, res: Response) {
  requireFxEnabled();
  const p = principalOf(req);
  requirePermission(p, 'fx.convert');
  const body = req.body ?? {};
  if (typeof body !== 'object' || Array.isArray(body)) throw new ApiError('MALFORMED_REQUEST', 'JSON object body required');
  const key = validateIdempotencyKey(req.header('idempotency-key') ?? undefined);
  const out = await withIdempotency({ workspaceId: p.workspaceId, userId: p.userId, route: 'POST /fx/conversions' }, key, body, async () => ({
    status: 200,
    body: { success: true, data: await convert(p, body) },
  }));
  if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(out.status).json(out.body);
}

export async function getWorkspaceFxPolicy(req: AuthRequest, res: Response) {
  requireFxEnabled();
  const p = principalOf(req);
  // Out-of-scope workspace ids are indistinguishable from missing ones (spec §14: 404).
  if (req.params.id !== p.workspaceId) throw new ApiError('NOT_FOUND', 'Workspace not found');
  requirePermission(p, 'fx.policy.view');
  res.json({ success: true, data: { workspace_id: p.workspaceId, ...defaultPolicy() } });
}

/**
 * GET /api/v1/fx/reports/campaign-spend?reporting_currency=USD[&as_of=YYYY-MM-DD]
 * Read-only, indicative. Rows are loaded for the caller's own workspace only.
 */
export async function getCampaignSpendReport(req: AuthRequest, res: Response) {
  requireFxEnabled();
  const p = principalOf(req);
  requirePermission(p, 'fx.report.view');
  const { campaignSpendReport } = await import('./spendReport');
  const { isFeatureEnabled } = await import('../../shared/i18nfx/features');
  if (!isFeatureEnabled('FX_REPORTING')) throw new ApiError('FEATURE_DISABLED', 'Reporting-currency normalisation is not enabled');
  const { supabaseAdmin } = await import('../../shared/supabase');
  const { data, error } = await supabaseAdmin
    .from('campaigns')
    .select('budget_currency, spend_recorded, budget_total')
    .eq('workspace_id', p.workspaceId);
  if (error) throw new ApiError('PROVIDER_UNAVAILABLE', 'Campaign data is unavailable', { retryable: true });
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: await campaignSpendReport(data ?? [], { reporting_currency: req.query.reporting_currency, as_of: req.query.as_of }) });
}

/**
 * GET /api/v1/fx/display-rates?to=EUR[&from=USD,INR] — indicative rates for showing
 * stored amounts in the user's display currency. Read-only: writes nothing.
 */
export async function getDisplayRates(req: AuthRequest, res: Response) {
  requireFxEnabled();
  const p = principalOf(req);
  requirePermission(p, 'fx.convert');
  res.setHeader('Cache-Control', 'private, max-age=300');
  res.json({ success: true, data: await displayRates({ to: req.query.to, from: req.query.from }) });
}

/** GET /api/v1/fx/conversions?limit=20 — the caller's own recent conversions. */
export async function getMyConversions(req: AuthRequest, res: Response) {
  requireFxEnabled();
  const p = principalOf(req);
  requirePermission(p, 'fx.convert');
  res.setHeader('Cache-Control', 'no-store');
  res.json({ success: true, data: await listMyConversions(p, req.query.limit) });
}

/** POST /api/v1/agents/:id/tools/convert-currency — governed, deterministic, indicative. */
export async function postAgentConvertCurrency(req: AuthRequest, res: Response) {
  requireFxEnabled();
  const p = principalOf(req);
  requirePermission(p, 'fx.agent.invoke');
  const body = req.body ?? {};
  if (typeof body !== 'object' || Array.isArray(body)) throw new ApiError('MALFORMED_REQUEST', 'JSON object body required');
  const key = validateIdempotencyKey(req.header('idempotency-key') ?? undefined);
  const out = await withIdempotency({ workspaceId: p.workspaceId, userId: p.userId, route: `POST /agents/${req.params.id}/tools/convert-currency` }, key, body, async () => ({
    status: 200,
    body: { success: true, data: await agentConvertCurrency(p, String(req.params.id), body) },
  }));
  if (out.replayed) res.setHeader('Idempotent-Replayed', 'true');
  res.status(out.status).json(out.body);
}
