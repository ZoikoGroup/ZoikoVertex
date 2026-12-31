/**
 * Freshness for DAILY reference rates (spec §11, "Daily reference" row).
 *
 * A daily batch published for date D is FRESH until the next scheduled
 * publication (next business day at PUBLISH_HOUR_UTC) plus a grace window.
 * After that it is DELAYED (indicative calculator only, with a warning) until
 * HARD_STALE_HOURS more have passed, then HARD_STALE (no new calculations
 * unless the caller asked for an explicit historical date).
 *
 * Known limitation: provider-specific holiday calendars are NOT modelled; on a
 * public holiday the batch will show DELAYED rather than FRESH. This errs on
 * the side of warning, never on the side of claiming freshness.
 *
 * These rates are daily references — they must never be labelled "live".
 */
import type { Freshness } from './types';

export interface DailyFreshnessPolicy {
  publishHourUtc: number;   // expected publication time of the next day's batch
  graceHours: number;       // spec: next publication + 2 hours
  hardStaleHours: number;   // spec: after 24 hours beyond the deadline
}

export const DEFAULT_DAILY_POLICY: DailyFreshnessPolicy = {
  publishHourUtc: 16,
  graceHours: 2,
  hardStaleHours: 24,
};

function nextBusinessDay(dateYmd: string): Date {
  const d = new Date(`${dateYmd}T00:00:00Z`);
  do { d.setUTCDate(d.getUTCDate() + 1); } while (d.getUTCDay() === 0 || d.getUTCDay() === 6);
  return d;
}

export function freshUntil(effectiveDate: string, policy: DailyFreshnessPolicy = DEFAULT_DAILY_POLICY): Date {
  const next = nextBusinessDay(effectiveDate);
  next.setUTCHours(policy.publishHourUtc + policy.graceHours, 0, 0, 0);
  return next;
}

export function dailyFreshness(effectiveDate: string, now: Date, policy: DailyFreshnessPolicy = DEFAULT_DAILY_POLICY): Exclude<Freshness, 'HISTORICAL'> {
  const fresh = freshUntil(effectiveDate, policy);
  if (now.getTime() <= fresh.getTime()) return 'FRESH';
  if (now.getTime() <= fresh.getTime() + policy.hardStaleHours * 3600_000) return 'DELAYED';
  return 'HARD_STALE';
}
