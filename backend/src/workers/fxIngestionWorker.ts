/**
 * Daily reference-rate ingestion (spec §11).
 *
 * Runs only when FEATURE_FX_INGESTION_ENABLED (and FEATURE_FX_ENABLED) are on.
 * The source publishes daily, so the default poll is every 6 hours; a
 * licensed intraday feed would use the spec's 15-minute cadence.
 *
 * Known limitation (shared with every existing worker): setInterval in-process,
 * no distributed lock. Run one API instance with this flag on.
 */
import { logger } from '../shared/logger';
import { isFeatureEnabled } from '../shared/i18nfx/features';
import { FrankfurterAdapter } from '../domains/fx/providers/frankfurter';
import { ingestLatest, ingestPreviousDays } from '../domains/fx/ingestion';
import { fxStore } from '../domains/fx/store';

let timer: NodeJS.Timeout | null = null;
let running = false;

export async function runFxIngestionOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const adapter = new FrankfurterAdapter({ dataset: process.env.FX_FRANKFURTER_DATASET || 'BLENDED' });
    const out = await ingestLatest(adapter, fxStore());
    logger.info({ ...out, quarantined: out.quarantined.length, missing: out.missing.length }, '[fx-ingestion] completed');
    if (out.quarantined.length) logger.warn({ quotes: out.quarantined }, '[fx-ingestion] quotes quarantined — Finance review required');
    // Previous days too (default 3, as the display look-back), so same-date pairs remain available
    // when the latest batch mixes dates (weekends, holidays).
    const back = await ingestPreviousDays(adapter, fxStore(), { days: Number(process.env.FX_INGESTION_BACKFILL_DAYS ?? 3) });
    logger.info({ backfill: back }, '[fx-ingestion] previous-day batches checked');
  } catch (err) {
    logger.error({ err: err instanceof Error ? err.message : String(err) }, '[fx-ingestion] failed — existing snapshots remain in force');
  } finally {
    running = false;
  }
}

export function startFxIngestionWorker(): void {
  if (!isFeatureEnabled('FX') || !isFeatureEnabled('FX_INGESTION')) return;
  const minutes = Math.max(15, Number(process.env.FX_INGESTION_INTERVAL_MINUTES) || 360);
  void runFxIngestionOnce();
  timer = setInterval(() => { void runFxIngestionOnce(); }, minutes * 60_000);
  timer.unref?.();
  logger.info({ minutes }, '[fx-ingestion] worker started');
}

export function stopFxIngestionWorker(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
