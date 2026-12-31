import { browserZone, formatOffset, formatScheduleTime, resolveZone, zoneCity } from "@/lib/timezone";

/** The fields of a workflow instance (GET /agents/workflows/active) this reads. */
export interface ScheduledRunFields {
  status?: string | null;
  /** Set by the backend for Publish Hub "Schedule for Later" runs. */
  scheduled?: boolean;
  /** Older backends: a scheduled post's run has trigger_type "schedule". */
  trigger_type?: string | null;
  /** When the post publishes. */
  due_at?: string | null;
  /** Zone the post was scheduled in; null when none was stored. */
  timezone?: string | null;
}

/**
 * Active Workflows view of a scheduled post still waiting for its time:
 * status "Scheduled" and next step "Publishes Thu, Dec 24, 12:15 AM · New York (UTC-05:00)".
 * Null for Publish Now runs and for scheduled runs that finished or were flagged.
 */
export function scheduledRunView(
  instance: ScheduledRunFields,
  fallbackZone: string = browserZone(),
  now: Date = new Date(),
  locale: string = "en",
): { status: "Scheduled"; nextStep?: string; parts?: { when: string; city: string; offset: string } } | null {
  const scheduled = instance.scheduled ?? instance.trigger_type === "schedule";
  if (!scheduled || instance.status !== "pending") return null;

  const due = instance.due_at ? new Date(instance.due_at) : null;
  if (!due || Number.isNaN(due.getTime())) return { status: "Scheduled" };

  const zone = resolveZone(instance.timezone, fallbackZone);
  const when = formatScheduleTime(due.toISOString(), zone, now, locale);
  const parts = { when, city: zoneCity(zone), offset: formatOffset(zone, due) };
  // `parts` lets a translated UI build its own sentence; `nextStep` stays the English one.
  return { status: "Scheduled", nextStep: `Publishes ${parts.when} · ${parts.city} (${parts.offset})`, parts };
}
