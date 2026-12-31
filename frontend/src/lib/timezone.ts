/**
 * Timezone helpers for scheduling: turn a wall-clock date + time in any IANA
 * zone into the UTC instant the scheduler stores, and build the searchable
 * zone list used by the timezone picker. Intl only — no date library.
 */

/**
 * Older names some browsers (V8/Chrome, Node) still report, mapped to the
 * current IANA name. Chrome in India reports `Asia/Calcutta`, for example.
 */
const LEGACY_ZONE_NAMES: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Rangoon': 'Asia/Yangon',
  'Europe/Kiev': 'Europe/Kyiv',
  'Atlantic/Faeroe': 'Atlantic/Faroe',
  'America/Godthab': 'America/Nuuk',
  'Pacific/Truk': 'Pacific/Chuuk',
  'Pacific/Ponape': 'Pacific/Pohnpei',
  'Pacific/Enderbury': 'Pacific/Kanton',
  'America/Buenos_Aires': 'America/Argentina/Buenos_Aires',
  'America/Catamarca': 'America/Argentina/Catamarca',
  'America/Cordoba': 'America/Argentina/Cordoba',
  'America/Jujuy': 'America/Argentina/Jujuy',
  'America/Mendoza': 'America/Argentina/Mendoza',
  'America/Indianapolis': 'America/Indiana/Indianapolis',
  'America/Louisville': 'America/Kentucky/Louisville',
};

/** Used only when the browser cannot list its zones (very old engines). */
const FALLBACK_ZONES = [
  'UTC', 'Asia/Kolkata', 'Europe/London', 'Europe/Paris', 'Europe/Berlin',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'America/Sao_Paulo', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Dhaka', 'Asia/Singapore',
  'Asia/Shanghai', 'Asia/Tokyo', 'Australia/Sydney', 'Pacific/Auckland', 'Africa/Johannesburg',
];

/** Shown at the top of the picker before the user types anything. */
export const POPULAR_ZONES = [
  'UTC', 'Asia/Kolkata', 'Europe/London', 'America/New_York', 'America/Los_Angeles',
  'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney',
];

/**
 * Abbreviations and country names people type that do not appear in the zone
 * id or long name. A query equal to a key ranks these zones first.
 */
const SEARCH_ALIASES: Record<string, string[]> = {
  ist: ['Asia/Kolkata'],
  india: ['Asia/Kolkata'],
  est: ['America/New_York'],
  edt: ['America/New_York'],
  et: ['America/New_York'],
  cst: ['America/Chicago'],
  cdt: ['America/Chicago'],
  mst: ['America/Denver'],
  mdt: ['America/Denver'],
  pst: ['America/Los_Angeles'],
  pdt: ['America/Los_Angeles'],
  pt: ['America/Los_Angeles'],
  us: ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'],
  usa: ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'],
  gmt: ['Europe/London', 'UTC'],
  bst: ['Europe/London'],
  uk: ['Europe/London'],
  utc: ['UTC'],
  cet: ['Europe/Paris', 'Europe/Berlin'],
  cest: ['Europe/Paris', 'Europe/Berlin'],
  gst: ['Asia/Dubai'],
  uae: ['Asia/Dubai'],
  pkt: ['Asia/Karachi'],
  pakistan: ['Asia/Karachi'],
  bangladesh: ['Asia/Dhaka'],
  nepal: ['Asia/Kathmandu'],
  sgt: ['Asia/Singapore'],
  hkt: ['Asia/Hong_Kong'],
  china: ['Asia/Shanghai'],
  jst: ['Asia/Tokyo'],
  japan: ['Asia/Tokyo'],
  aest: ['Australia/Sydney'],
  aedt: ['Australia/Sydney'],
  australia: ['Australia/Sydney', 'Australia/Melbourne', 'Australia/Perth'],
  nzst: ['Pacific/Auckland'],
  nzdt: ['Pacific/Auckland'],
};

export function canonicalZone(tz: string): string {
  return LEGACY_ZONE_NAMES[tz] ?? tz;
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(tz: string): Intl.DateTimeFormat {
  let f = partsFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    partsFormatters.set(tz, f);
  }
  return f;
}

export function isValidTimeZone(tz: string): boolean {
  if (!tz) return false;
  try {
    partsFormatter(tz);
    return true;
  } catch {
    return false;
  }
}

/** The wall clock in `tz` at `instant`, expressed as if it were a UTC timestamp. */
function wallClockMs(tz: string, instant: Date): number {
  const parts: Record<string, number> = {};
  for (const p of partsFormatter(tz).formatToParts(instant)) {
    if (p.type !== 'literal') parts[p.type] = Number(p.value);
  }
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** Minutes east of UTC that `tz` is at `instant` (India = 330, New York winter = -300). */
export function getOffsetMinutes(tz: string, instant: Date): number {
  const ms = instant.getTime();
  const wholeSecond = ms - (((ms % 1000) + 1000) % 1000);
  return Math.round((wallClockMs(tz, instant) - wholeSecond) / 60_000);
}

export function formatOffset(tz: string, instant: Date = new Date()): string {
  const minutes = getOffsetMinutes(tz, instant);
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `UTC${sign}${hh}:${mm}`;
}

export type WallTimeResult = { iso: string } | { error: 'invalid' | 'nonexistent' };

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^(\d{2}):(\d{2})$/;
const DAY_MS = 24 * 60 * 60_000;

/**
 * The UTC instant at which the wall clock in `tz` reads `date` `time`.
 *
 * - `nonexistent`: the time is skipped by a spring-forward clock change.
 * - A time repeated by a fall-back change resolves to the earlier instant
 *   (the first time the clock shows it).
 */
export function zonedWallTimeToUtc(date: string, time: string, tz: string): WallTimeResult {
  const d = DATE_RE.exec(date);
  const t = TIME_RE.exec(time);
  if (!d || !t || !isValidTimeZone(tz)) return { error: 'invalid' };

  const [year, month, day] = [Number(d[1]), Number(d[2]), Number(d[3])];
  const [hour, minute] = [Number(t[1]), Number(t[2])];
  if (hour > 23 || minute > 59) return { error: 'invalid' };

  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    return { error: 'invalid' };
  }

  // A clock change near `wall` means one of the offsets a day either side
  // applies. Try both; keep those that read back as the requested wall time.
  const offsetBefore = getOffsetMinutes(tz, new Date(wall - DAY_MS));
  const offsetAfter = getOffsetMinutes(tz, new Date(wall + DAY_MS));
  const candidates = [...new Set([offsetBefore, offsetAfter])]
    .map(offset => wall - offset * 60_000)
    .filter(utc => wallClockMs(tz, new Date(utc)) === wall);

  if (candidates.length === 0) return { error: 'nonexistent' };
  return { iso: new Date(Math.min(...candidates)).toISOString() };
}

/** `YYYY-MM-DD` of the calendar day in `tz` at `now`. */
export function todayInZone(tz: string, now: Date = new Date()): string {
  return new Date(wallClockMs(tz, now)).toISOString().slice(0, 10);
}

/** `locale` is the UI language (BCP 47); English unless a caller passes the user's language. */
export function formatInZone(iso: string, tz: string, options: Intl.DateTimeFormatOptions, locale: string = 'en'): string {
  return new Date(iso).toLocaleString(locale, { ...options, timeZone: tz });
}

/** The browser's own zone, current IANA name (`Asia/Calcutta` -> `Asia/Kolkata`). */
export function browserZone(): string {
  try {
    return canonicalZone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
  } catch {
    return 'UTC';
  }
}

/** `tz` (current IANA name) when it is a real zone, else `fallbackZone`. */
export function resolveZone(tz: string | null | undefined, fallbackZone: string = browserZone()): string {
  return tz && isValidTimeZone(tz) ? canonicalZone(tz) : canonicalZone(fallbackZone);
}

/**
 * `iso` read in the zone a post belongs to, that zone named first:
 * `New York (UTC-05:00) · 12/24/2026, 12:15:00 AM`. A post with no zone (or an
 * unknown one) is read in `fallbackZone`, still named, so no time is ambiguous.
 */
export function formatWithZone(
  iso: string,
  tz: string | null | undefined,
  options: Intl.DateTimeFormatOptions,
  fallbackZone: string = browserZone(),
  locale: string = 'en',
): string {
  const instant = new Date(iso);
  if (Number.isNaN(instant.getTime())) return iso;
  const zone = resolveZone(tz, fallbackZone);
  return `${zoneCity(zone)} (${formatOffset(zone, instant)}) · ${formatInZone(iso, zone, options, locale)}`;
}

/** Day and time format used by the scheduler: `Wed, Dec 23, 11:50 AM`. */
export const SCHEDULE_FORMAT: Intl.DateTimeFormatOptions = {
  weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
};

/**
 * `iso` as wall time in `tz` (`Wed, Dec 30, 12:50 AM`). Adds the year when it is
 * not the current year in `tz` (`Mon, Dec 30, 2024, 12:50 AM`), so a date box
 * left on a wrong year is visible.
 */
export function formatScheduleTime(iso: string, tz: string, now: Date = new Date(), locale: string = 'en'): string {
  const sameYear = todayInZone(tz, new Date(iso)).slice(0, 4) === todayInZone(tz, now).slice(0, 4);
  return formatInZone(iso, tz, sameYear ? SCHEDULE_FORMAT : { ...SCHEDULE_FORMAT, year: 'numeric' }, locale);
}

/**
 * Why a scheduled instant cannot be used, or null if it is still ahead.
 * Both times are read in `tz`, so the user sees the clock of the zone they picked.
 */
export function pastScheduleMessage(iso: string, tz: string, now: Date = new Date()): string | null {
  const past = pastScheduleParts(iso, tz, now);
  return past && `${past.chosen} has already passed in ${past.city}. It is now ${past.current} there.`;
}

/** The parts of {@link pastScheduleMessage}, for a translated sentence; times formatted in `locale`. */
export function pastScheduleParts(
  iso: string, tz: string, now: Date = new Date(), locale: string = 'en',
): { chosen: string; city: string; current: string } | null {
  if (new Date(iso).getTime() > now.getTime()) return null;
  return {
    chosen: formatScheduleTime(iso, tz, now, locale),
    city: zoneCity(tz),
    current: formatInZone(now.toISOString(), tz, SCHEDULE_FORMAT, locale),
  };
}

/** Every zone the browser knows, current IANA names, `UTC` included, A–Z. */
export function listTimeZones(): string[] {
  let raw: string[];
  try {
    raw = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.('timeZone') ?? FALLBACK_ZONES;
  } catch {
    raw = FALLBACK_ZONES;
  }
  const zones = new Set(raw.map(canonicalZone));
  zones.add('UTC');
  return [...zones].sort((a, b) => a.localeCompare(b));
}

export interface ZoneOption {
  id: string;
  city: string;
  longName: string;
  offset: string;
  offsetMinutes: number;
  searchText: string;
}

const longNameFormatters = new Map<string, Intl.DateTimeFormat>();

function longZoneName(tz: string, instant: Date): string {
  try {
    let f = longNameFormatters.get(tz);
    if (!f) {
      f = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'long' });
      longNameFormatters.set(tz, f);
    }
    return f.formatToParts(instant).find(p => p.type === 'timeZoneName')?.value ?? '';
  } catch {
    return '';
  }
}

/** City name shown for a zone: `America/New_York` -> `New York`. */
export function zoneCity(tz: string): string {
  return tz === 'UTC' ? 'UTC' : tz.split('/').pop()!.replace(/_/g, ' ');
}

export function buildZoneOptions(now: Date = new Date()): ZoneOption[] {
  return listTimeZones().map(id => {
    const offsetMinutes = getOffsetMinutes(id, now);
    const offset = formatOffset(id, now);
    const city = zoneCity(id);
    const longName = longZoneName(id, now);
    const sign = offsetMinutes < 0 ? '-' : '+';
    const abs = Math.abs(offsetMinutes);
    const shortOffset = `${sign}${Math.floor(abs / 60)}${abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : ''}`;
    const searchText = [
      id.replace(/[/_]/g, ' '),
      longName,
      offset,
      `utc${shortOffset}`,
      `gmt${shortOffset}`,
      `gmt${offset.slice(3)}`,
    ].join(' ').toLowerCase();
    return { id, city, longName, offset, offsetMinutes, searchText };
  });
}

/**
 * Options matching every word of `query`, best first: abbreviation/country
 * aliases, then zones whose city starts with the query, then the rest.
 */
export function filterTimeZones(options: ZoneOption[], query: string): ZoneOption[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return options;

  const aliasIds = SEARCH_ALIASES[q] ?? [];
  const words = q.split(' ');
  const rank = (o: ZoneOption): number => {
    const aliasIndex = aliasIds.indexOf(o.id);
    if (aliasIndex !== -1) return aliasIndex;
    if (!words.every(w => o.searchText.includes(w))) return -1;
    if (o.city.toLowerCase().startsWith(q)) return 100;
    return 200;
  };

  return options
    .map((o, index) => ({ o, index, r: rank(o) }))
    .filter(x => x.r !== -1)
    .sort((a, b) => a.r - b.r || a.index - b.index)
    .map(x => x.o);
}
