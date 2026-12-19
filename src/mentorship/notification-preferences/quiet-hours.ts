/**
 * Time-zone-aware quiet hours. Pure functions over Intl, no dependencies.
 * A window is local wall-clock "HH:mm" in the user's IANA zone and may wrap
 * midnight (22:00 to 07:00). Start is inclusive, end is exclusive.
 */

const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ZONE_SHAPE = /^[A-Za-z][A-Za-z0-9_+-]*(\/[A-Za-z0-9_+-]+){0,2}$/;

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || tz.length > 64 || !ZONE_SHAPE.test(tz))
    return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function parseHHmm(value: string): number | null {
  const m = HH_MM.exec(value);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
function formatterFor(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    formatters.set(tz, f);
  }
  return f;
}

/** Minutes since local midnight in `tz` at `date`. */
export function localMinutes(date: Date, tz: string): number {
  const parts = formatterFor(tz).formatToParts(date);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? 0);
  return (h % 24) * 60 + m;
}

export function isInQuietHours(
  now: Date,
  tz: string,
  start: string,
  end: string,
): boolean {
  const s = parseHHmm(start);
  const e = parseHHmm(end);
  if (s === null || e === null || s === e) return false;
  const t = localMinutes(now, tz);
  return s < e ? t >= s && t < e : t >= s || t < e;
}

/** Signed shortest difference between two minute-of-day values, in (-720, 720]. */
function signedDiff(target: number, actual: number): number {
  let d = (target - actual) % 1440;
  if (d > 720) d -= 1440;
  if (d <= -720) d += 1440;
  return d;
}

/**
 * The next instant at which local time reaches `end`, for a caller that is
 * currently inside the window. Corrects iteratively so a daylight-saving
 * change between now and the end does not leave it an hour off. If the exact
 * local time does not exist that day (spring-forward gap) it lands on the
 * nearest instant at or after the end.
 */
export function quietHoursEnd(now: Date, tz: string, end: string): Date {
  const e = parseHHmm(end);
  if (e === null) return now;
  const startOfMinute = Math.floor(now.getTime() / 60_000) * 60_000;
  const ahead = (e - localMinutes(now, tz) + 1440) % 1440 || 1440;
  let candidate = startOfMinute + ahead * 60_000;
  for (let i = 0; i < 4; i += 1) {
    const d = signedDiff(e, localMinutes(new Date(candidate), tz));
    if (d === 0) break;
    candidate += d * 60_000;
  }
  while (candidate <= now.getTime()) candidate += 60_000;
  return new Date(candidate);
}
