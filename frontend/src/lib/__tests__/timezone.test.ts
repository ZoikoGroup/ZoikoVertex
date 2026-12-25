import { describe, it, expect } from 'vitest';
import {
  buildZoneOptions,
  canonicalZone,
  filterTimeZones,
  formatInZone,
  formatOffset,
  formatScheduleTime,
  formatWithZone,
  getOffsetMinutes,
  isValidTimeZone,
  listTimeZones,
  pastScheduleMessage,
  todayInZone,
  zonedWallTimeToUtc,
} from '../timezone';

describe('zonedWallTimeToUtc', () => {
  it('reads the wall time in India (UTC+05:30)', () => {
    expect(zonedWallTimeToUtc('2026-12-24', '09:00', 'Asia/Kolkata')).toEqual({ iso: '2026-12-24T03:30:00.000Z' });
  });

  it('reads the wall time in New York winter (EST, UTC-05:00)', () => {
    expect(zonedWallTimeToUtc('2026-12-24', '09:00', 'America/New_York')).toEqual({ iso: '2026-12-24T14:00:00.000Z' });
  });

  it('reads the wall time in New York summer (EDT, UTC-04:00)', () => {
    expect(zonedWallTimeToUtc('2026-07-01', '09:00', 'America/New_York')).toEqual({ iso: '2026-07-01T13:00:00.000Z' });
  });

  it('leaves UTC wall time unchanged', () => {
    expect(zonedWallTimeToUtc('2026-12-24', '09:00', 'UTC')).toEqual({ iso: '2026-12-24T09:00:00.000Z' });
  });

  it('handles a quarter-hour offset (Kathmandu, UTC+05:45)', () => {
    expect(zonedWallTimeToUtc('2026-12-24', '09:00', 'Asia/Kathmandu')).toEqual({ iso: '2026-12-24T03:15:00.000Z' });
  });

  it('crosses the date line backwards (Sydney summer, UTC+11:00)', () => {
    expect(zonedWallTimeToUtc('2026-12-24', '09:00', 'Australia/Sydney')).toEqual({ iso: '2026-12-23T22:00:00.000Z' });
  });

  it('accepts the legacy browser name Asia/Calcutta', () => {
    expect(zonedWallTimeToUtc('2026-12-24', '09:00', 'Asia/Calcutta')).toEqual({ iso: '2026-12-24T03:30:00.000Z' });
  });

  it('rejects a time skipped by a spring-forward clock change', () => {
    expect(zonedWallTimeToUtc('2026-03-08', '02:30', 'America/New_York')).toEqual({ error: 'nonexistent' });
  });

  it('picks the earlier instant for a repeated fall-back hour (New York)', () => {
    expect(zonedWallTimeToUtc('2026-11-01', '01:30', 'America/New_York')).toEqual({ iso: '2026-11-01T05:30:00.000Z' });
  });

  it('picks the earlier instant for a repeated fall-back hour (Sydney)', () => {
    expect(zonedWallTimeToUtc('2026-04-05', '02:30', 'Australia/Sydney')).toEqual({ iso: '2026-04-04T15:30:00.000Z' });
  });

  it('rejects malformed input and unknown zones', () => {
    expect(zonedWallTimeToUtc('2026-02-30', '09:00', 'UTC')).toEqual({ error: 'invalid' });
    expect(zonedWallTimeToUtc('2026-12-24', '25:00', 'UTC')).toEqual({ error: 'invalid' });
    expect(zonedWallTimeToUtc('24/12/2026', '09:00', 'UTC')).toEqual({ error: 'invalid' });
    expect(zonedWallTimeToUtc('2026-12-24', '09:00', 'Mars/Olympus')).toEqual({ error: 'invalid' });
  });
});

describe('offsets and formatting', () => {
  const december = new Date('2026-12-24T00:00:00.000Z');

  it('getOffsetMinutes returns minutes east of UTC', () => {
    expect(getOffsetMinutes('Asia/Kolkata', december)).toBe(330);
    expect(getOffsetMinutes('America/New_York', december)).toBe(-300);
    expect(getOffsetMinutes('UTC', december)).toBe(0);
  });

  it('formatOffset prints a signed UTC offset', () => {
    expect(formatOffset('Asia/Kolkata', december)).toBe('UTC+05:30');
    expect(formatOffset('America/New_York', december)).toBe('UTC-05:00');
    expect(formatOffset('UTC', december)).toBe('UTC+00:00');
  });

  it('todayInZone gives the calendar date in that zone', () => {
    const lateEveningUtc = new Date('2026-12-23T20:00:00.000Z');
    expect(todayInZone('Asia/Kolkata', lateEveningUtc)).toBe('2026-12-24');
    expect(todayInZone('America/New_York', lateEveningUtc)).toBe('2026-12-23');
  });

  it('formatInZone renders an instant as wall time in the zone', () => {
    expect(formatInZone('2026-12-24T14:00:00.000Z', 'America/New_York', { hour: '2-digit', minute: '2-digit', hour12: false })).toBe('09:00');
  });
});

describe('pastScheduleMessage', () => {
  // 24 Dec 10:18 in India = 23 Dec 11:48 PM in New York.
  const now = new Date('2026-12-24T04:48:00.000Z');
  const plain = (s: string | null) => s?.replace(/\s/g, ' ') ?? null;

  it('is null for a time still ahead', () => {
    // 23 Dec 23:50 New York = 24 Dec 04:50 UTC, two minutes ahead.
    expect(pastScheduleMessage('2026-12-24T04:50:00.000Z', 'America/New_York', now)).toBeNull();
  });

  it('names the chosen time and the time now, both in the chosen zone', () => {
    // 23 Dec 11:50 AM New York: twelve hours gone.
    expect(plain(pastScheduleMessage('2026-12-23T16:50:00.000Z', 'America/New_York', now))).toBe(
      'Wed, Dec 23, 11:50 AM has already passed in New York. It is now Wed, Dec 23, 11:48 PM there.',
    );
  });

  it('treats the current minute as past', () => {
    expect(pastScheduleMessage(now.toISOString(), 'UTC', now)).not.toBeNull();
  });

  it('shows the year when the chosen date is in another year', () => {
    // Date box left on 30-12-2024: 30 Dec 2024 00:50 New York.
    expect(plain(pastScheduleMessage('2024-12-30T05:50:00.000Z', 'America/New_York', now))).toBe(
      'Mon, Dec 30, 2024, 12:50 AM has already passed in New York. It is now Wed, Dec 23, 11:48 PM there.',
    );
  });
});

describe('formatWithZone', () => {
  const CARD: Intl.DateTimeFormatOptions = {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  };
  const plain = (s: string) => s.replace(/\s/g, ' ');

  it('reads the time in the post zone and names that zone first', () => {
    expect(plain(formatWithZone('2026-12-24T05:15:00.000Z', 'America/New_York', CARD, 'Asia/Kolkata')))
      .toBe('New York (UTC-05:00) · 12/24/2026, 12:15:00 AM');
  });

  it('uses the offset in force at that instant (New York summer)', () => {
    expect(plain(formatWithZone('2026-07-01T13:00:00.000Z', 'America/New_York', CARD, 'UTC')))
      .toBe('New York (UTC-04:00) · 07/01/2026, 09:00:00 AM');
  });

  it('falls back to the viewer zone, still named, when the post has none', () => {
    expect(plain(formatWithZone('2026-12-24T05:15:00.000Z', null, CARD, 'Asia/Kolkata')))
      .toBe('Kolkata (UTC+05:30) · 12/24/2026, 10:45:00 AM');
    expect(plain(formatWithZone('2026-12-24T05:15:00.000Z', 'Mars/Olympus', CARD, 'Asia/Calcutta')))
      .toBe('Kolkata (UTC+05:30) · 12/24/2026, 10:45:00 AM');
  });

  it('returns the input unchanged when it is not a date', () => {
    expect(formatWithZone('not-a-date', 'UTC', CARD, 'UTC')).toBe('not-a-date');
  });
});

describe('formatScheduleTime', () => {
  const now = new Date('2026-12-24T04:48:00.000Z');
  const plain = (s: string) => s.replace(/\s/g, ' ');

  it('leaves the year out for this year', () => {
    expect(plain(formatScheduleTime('2026-12-30T05:50:00.000Z', 'America/New_York', now))).toBe('Wed, Dec 30, 12:50 AM');
  });

  it('adds the year for another year, past or future', () => {
    expect(plain(formatScheduleTime('2024-12-30T05:50:00.000Z', 'America/New_York', now))).toBe('Mon, Dec 30, 2024, 12:50 AM');
    expect(plain(formatScheduleTime('2027-01-02T15:00:00.000Z', 'America/New_York', now))).toBe('Sat, Jan 2, 2027, 10:00 AM');
  });

  it('reads "this year" in the chosen zone, not UTC', () => {
    // 1 Jan 2027 03:00 UTC is still 31 Dec 2026 in New York.
    const nyNewYearsEve = new Date('2026-12-31T20:00:00.000Z');
    expect(plain(formatScheduleTime('2027-01-01T03:00:00.000Z', 'America/New_York', nyNewYearsEve))).toBe('Thu, Dec 31, 10:00 PM');
  });
});

describe('zone list', () => {
  it('canonicalZone maps legacy names to current IANA names', () => {
    expect(canonicalZone('Asia/Calcutta')).toBe('Asia/Kolkata');
    expect(canonicalZone('Europe/Kiev')).toBe('Europe/Kyiv');
    expect(canonicalZone('Europe/London')).toBe('Europe/London');
  });

  it('isValidTimeZone accepts real zones only', () => {
    expect(isValidTimeZone('Asia/Kolkata')).toBe(true);
    expect(isValidTimeZone('UTC')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus')).toBe(false);
    expect(isValidTimeZone('')).toBe(false);
  });

  it('listTimeZones has UTC and current names, no legacy duplicates', () => {
    const zones = listTimeZones();
    expect(zones).toContain('UTC');
    expect(zones).toContain('Asia/Kolkata');
    expect(zones).not.toContain('Asia/Calcutta');
    expect(new Set(zones).size).toBe(zones.length);
  });

  it('buildZoneOptions describes every zone', () => {
    const options = buildZoneOptions(new Date('2026-12-24T00:00:00.000Z'));
    expect(options.length).toBe(listTimeZones().length);
    const kolkata = options.find(o => o.id === 'Asia/Kolkata');
    expect(kolkata).toMatchObject({ city: 'Kolkata', offset: 'UTC+05:30', offsetMinutes: 330, longName: 'India Standard Time' });
    const newYork = options.find(o => o.id === 'America/New_York');
    expect(newYork?.city).toBe('New York');
  });
});

describe('filterTimeZones', () => {
  const options = buildZoneOptions(new Date('2026-12-24T00:00:00.000Z'));
  const ids = (q: string) => filterTimeZones(options, q).map(o => o.id);

  it('returns every zone for an empty query', () => {
    expect(ids('   ').length).toBe(options.length);
  });

  it('ranks the abbreviation IST to Kolkata first', () => {
    expect(ids('ist')[0]).toBe('Asia/Kolkata');
    expect(ids('IST')[0]).toBe('Asia/Kolkata');
  });

  it('matches a country alias', () => {
    expect(ids('india')[0]).toBe('Asia/Kolkata');
  });

  it('matches city words with a space instead of underscore', () => {
    expect(ids('new york')[0]).toBe('America/New_York');
    expect(ids('new y')[0]).toBe('America/New_York');
  });

  it('matches the long zone name', () => {
    expect(ids('eastern')).toContain('America/New_York');
    expect(ids('india standard')).toContain('Asia/Kolkata');
  });

  it('matches an offset with or without leading zero', () => {
    expect(ids('+05:30')).toContain('Asia/Kolkata');
    expect(ids('utc+5:30')).toContain('Asia/Kolkata');
  });

  it('puts the city prefix match first', () => {
    expect(ids('tokyo')[0]).toBe('Asia/Tokyo');
  });

  it('returns nothing for nonsense', () => {
    expect(ids('zzqqxx')).toEqual([]);
  });
});
