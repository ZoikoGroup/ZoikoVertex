/**
 * Route registration for ZV-ENG-I18N-FX-001 (spec §14), under the platform's
 * existing /api/v1 convention. All routes require an authenticated user; the
 * workspace comes from the session only. While a feature flag is off its
 * routes answer 404 FEATURE_DISABLED (except /global/capabilities, which
 * reports the flags).
 */
import type { Express, RequestHandler } from 'express';
import { handle } from '../../shared/i18nfx/errors';
import * as loc from './localizationController';
import * as fx from '../fx/fxController';
import { planRateLimit } from '../../shared/planLimits';
import { isFeatureEnabled } from '../../shared/i18nfx/features';
import { reapOrphanedTranslateRuns } from './translation/agentTool';
import { userRateLimit } from '../../shared/i18nfx/rateLimit';

export function registerI18nFxRoutes(app: Express, authenticate: RequestHandler, aiQuota: RequestHandler): void {
  // Request-size limit tighter than the global 50 MB parser (spec §06: 40 KB
  // text). The global express.json has already parsed the body by the time
  // these routes run, so enforce on the declared Content-Length.
  const small: RequestHandler = (req, res, next) => {
    // Chunked requests carry no Content-Length: measure the parsed body instead.
    const declared = Number(req.headers['content-length']);
    const len = Number.isFinite(declared) && req.headers['content-length'] !== undefined
      ? declared
      : (req.body === undefined ? 0 : Buffer.byteLength(JSON.stringify(req.body) ?? '', 'utf8'));
    if (len > 64 * 1024) {
      res.status(413).json({ success: false, error: { code: 'MALFORMED_REQUEST', message_key: 'errors.malformed_request', message: 'Request body too large', retryable: false } });
      return;
    }
    next();
  };

  // Close agent translation runs orphaned by a restart (only while translation is on; never in tests).
  if ((isFeatureEnabled('TRANSLATION') || isFeatureEnabled('FX')) && !process.env.VITEST) {
    const reap = () => reapOrphanedTranslateRuns().then(n => { if (n) console.warn(`[agent-translate] closed ${n} orphaned run(s)`); })
      .catch(err => console.error('[agent-translate] orphan scan failed', err instanceof Error ? err.message : 'unknown'));
    setTimeout(reap, 30_000).unref();
    setInterval(reap, 10 * 60_000).unref();
  }

  app.get('/api/v1/global/capabilities', authenticate, handle(loc.getCapabilities));
  app.get('/api/v1/me/global-preferences', authenticate, handle(loc.getMyPreferences));
  app.patch('/api/v1/me/global-preferences', small, authenticate, handle(loc.patchMyPreferences));

  app.post('/api/v1/translations', small, authenticate, userRateLimit('translate'), aiQuota, handle(loc.postTranslation));
  app.get('/api/v1/translations/quota', authenticate, handle(loc.getTranslationQuota));   // before /:id
  app.get('/api/v1/translations/:id', authenticate, handle(loc.getTranslationJob));
  app.delete('/api/v1/translations/:id', authenticate, handle(loc.deleteTranslationJob));
  app.post('/api/v1/translations/:id/variants', small, authenticate, handle(loc.postVariant));
  app.get('/api/v1/translation-variants', authenticate, handle(loc.getVariants));
  app.post('/api/v1/translation-variants/sync-reviews', small, authenticate, handle(loc.postSyncVariantReviews));
  app.patch('/api/v1/translation-variants/:variantId', small, authenticate, handle(loc.patchVariant));
  app.get('/api/v1/translation-glossary', authenticate, handle(loc.getGlossary));
  app.post('/api/v1/translation-glossary', small, authenticate, handle(loc.postGlossaryEntry));
  app.post('/api/v1/translation-glossary/:entryId/decision', small, authenticate, handle(loc.postGlossaryDecision));
  app.post('/api/v1/translation-variants/:variantId/submit-for-review', small, authenticate, handle(loc.postVariantReview));
  app.post('/api/v1/agents/:id/tools/translate', small, authenticate, userRateLimit('agent_tool'), planRateLimit('ai'), aiQuota, handle(loc.postAgentTranslate));

  app.get('/api/v1/fx/currencies', authenticate, handle(fx.getCurrencies));
  app.get('/api/v1/fx/status', authenticate, handle(fx.getRateStatus));
  app.get('/api/v1/fx/display-rates', authenticate, userRateLimit('fx_convert'), handle(fx.getDisplayRates));
  app.post('/api/v1/fx/conversions', small, authenticate, userRateLimit('fx_convert'), handle(fx.postConversion));
  app.get('/api/v1/fx/conversions', authenticate, handle(fx.getMyConversions));
  app.get('/api/v1/workspaces/:id/fx-policy', authenticate, handle(fx.getWorkspaceFxPolicy));
  app.get('/api/v1/fx/reports/campaign-spend', authenticate, handle(fx.getCampaignSpendReport));
  app.post('/api/v1/agents/:id/tools/convert-currency', small, authenticate, userRateLimit('agent_tool'), planRateLimit('general'), handle(fx.postAgentConvertCurrency));
  app.get('/api/v1/agent-tools/schemas', authenticate, handle(loc.getAgentToolSchemas));
}
