import { isInQuietHours, isValidTimeZone, localMinutes, parseHHmm, quietHoursEnd } from './quiet-hours';

const at = (iso: string) => new Date(iso);
const localHM = (d: Date, tz: string) => {
  const m = localMinutes(d, tz);
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

describe('quiet hours', () => {
  describe('isValidTimeZone / parseHHmm', () => {
    it.each(['UTC', 'Africa/Lagos', 'America/New_York', 'Asia/Kolkata', 'America/Argentina/Buenos_Aires'])('accepts %s', (tz) => {
      expect(isValidTimeZone(tz)).toBe(true);
    });
    it.each(['', 'Mars/Base', 'Not a zone', '../etc/passwd', 'a'.repeat(80), 42, null, undefined, '+01:00'])('rejects %p', (tz) => {
      expect(isValidTimeZone(tz)).toBe(false);
    });
    it('parses strict HH:mm only', () => {
      expect(parseHHmm('00:00')).toBe(0);
      expect(parseHHmm('23:59')).toBe(1439);
      for (const bad of ['24:00', '7:00', '07:60', '0700', '', '07:00:00']) expect(parseHHmm(bad)).toBeNull();
    });
  });

  describe('isInQuietHours', () => {
    it('uses the user zone, not the server zone (Lagos is UTC+1)', () => {
      // 21:30 UTC = 22:30 Lagos: inside 22:00-07:00 in Lagos, outside in UTC.
      const now = at('2026-12-19T21:30:00Z');
      expect(isInQuietHours(now, 'Africa/Lagos', '22:00', '07:00')).toBe(true);
      expect(isInQuietHours(now, 'UTC', '22:00', '07:00')).toBe(false);
    });
    it('handles a window that wraps midnight, start inclusive and end exclusive', () => {
      const tz = 'UTC';
      expect(isInQuietHours(at('2026-12-19T22:00:00Z'), tz, '22:00', '07:00')).toBe(true);
      expect(isInQuietHours(at('2026-12-19T21:59:00Z'), tz, '22:00', '07:00')).toBe(false);
      expect(isInQuietHours(at('2026-12-20T06:59:00Z'), tz, '22:00', '07:00')).toBe(true);
      expect(isInQuietHours(at('2026-12-20T07:00:00Z'), tz, '22:00', '07:00')).toBe(false);
    });
    it('handles a same-day window', () => {
      expect(isInQuietHours(at('2026-12-19T13:00:00Z'), 'UTC', '12:00', '14:00')).toBe(true);
      expect(isInQuietHours(at('2026-12-19T14:00:00Z'), 'UTC', '12:00', '14:00')).toBe(false);
    });
    it('handles a half-hour-offset zone (Kolkata UTC+5:30)', () => {
      expect(isInQuietHours(at('2026-12-19T17:00:00Z'), 'Asia/Kolkata', '22:00', '07:00')).toBe(true); // 22:30 IST
      expect(isInQuietHours(at('2026-12-19T16:00:00Z'), 'Asia/Kolkata', '22:00', '07:00')).toBe(false); // 21:30 IST
    });
    it('treats equal start and end, or garbage, as no quiet hours', () => {
      expect(isInQuietHours(at('2026-12-19T03:00:00Z'), 'UTC', '07:00', '07:00')).toBe(false);
      expect(isInQuietHours(at('2026-12-19T03:00:00Z'), 'UTC', 'xx', '07:00')).toBe(false);
    });
  });

  describe('quietHoursEnd', () => {
    it('is the next local end time, tonight or tomorrow', () => {
      expect(quietHoursEnd(at('2026-12-19T22:30:00Z'), 'UTC', '07:00').toISOString()).toBe('2026-12-20T07:00:00.000Z');
      expect(quietHoursEnd(at('2026-12-19T03:10:00Z'), 'UTC', '07:00').toISOString()).toBe('2026-12-19T07:00:00.000Z');
    });
    it('is expressed in the user zone (Lagos 07:00 = 06:00Z)', () => {
      const end = quietHoursEnd(at('2026-12-19T21:30:00Z'), 'Africa/Lagos', '07:00');
      expect(end.toISOString()).toBe('2026-12-20T06:00:00.000Z');
      expect(localHM(end, 'Africa/Lagos')).toBe('07:00');
    });
    it('discards seconds so the end lands exactly on the minute', () => {
      expect(quietHoursEnd(at('2026-12-19T06:59:41Z'), 'UTC', '07:00').toISOString()).toBe('2026-12-19T07:00:00.000Z');
    });
    it('is always strictly after now', () => {
      const now = at('2026-12-19T07:00:00Z');
      expect(quietHoursEnd(now, 'UTC', '07:00').getTime()).toBeGreaterThan(now.getTime());
    });
    it('stays correct across spring-forward in New York (2026-03-08)', () => {
      // 02:00 EST jumps to 03:00 EDT. Inside 22:00-07:00 on the night before.
      const now = at('2026-03-08T04:00:00Z'); // 23:00 EST on 03-07
      expect(isInQuietHours(now, 'America/New_York', '22:00', '07:00')).toBe(true);
      const end = quietHoursEnd(now, 'America/New_York', '07:00');
      expect(localHM(end, 'America/New_York')).toBe('07:00');
      expect(end.toISOString()).toBe('2026-03-08T11:00:00.000Z'); // 07:00 EDT = 11:00Z, only 8h after a 9h-looking night
    });
    it('stays correct across fall-back in New York (2026-11-01)', () => {
      const now = at('2026-11-01T03:00:00Z'); // 23:00 EDT on 10-31
      const end = quietHoursEnd(now, 'America/New_York', '07:00');
      expect(localHM(end, 'America/New_York')).toBe('07:00');
      expect(end.toISOString()).toBe('2026-11-01T12:00:00.000Z'); // 07:00 EST = 12:00Z
    });
    it('handles Kolkata (UTC+5:30)', () => {
      const end = quietHoursEnd(at('2026-12-19T17:00:00Z'), 'Asia/Kolkata', '07:00');
      expect(localHM(end, 'Asia/Kolkata')).toBe('07:00');
      expect(end.toISOString()).toBe('2026-12-20T01:30:00.000Z');
    });
  });
});
