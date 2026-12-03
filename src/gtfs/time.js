// -----------------------------------------------------------------------------
// Time helpers for GTFS schedules.
//
// GTFS times are local times of the agency (Europe/Paris for Astuce) counted
// from "noon minus 12 hours" of the service day, and may exceed 24:00:00 for
// the trips running after midnight. The container clock runs in UTC: these
// helpers convert with Intl, so no timezone library is needed and daylight
// saving time is handled.
// -----------------------------------------------------------------------------

export const NETWORK_TIMEZONE = 'Europe/Paris';

const formatters = new Map();

function formatter(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(
      timeZone,
      new Intl.DateTimeFormat('en-US', {
        timeZone,
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }),
    );
  }
  return formatters.get(timeZone);
}

/**
 * Wall-clock parts of an instant in a time zone.
 * @param {number} epochMs
 */
export function zonedParts(epochMs, timeZone = NETWORK_TIMEZONE) {
  const parts = {};
  for (const { type, value } of formatter(timeZone).formatToParts(new Date(epochMs))) {
    if (type !== 'literal') parts[type] = Number(value);
  }
  return parts;
}

// Offset of the time zone from UTC at an instant, in milliseconds.
function offsetMs(epochMs, timeZone) {
  const p = zonedParts(epochMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(epochMs / 1000) * 1000;
}

/**
 * Service date (YYYYMMDD) of a day offset from the local date of `epochMs`.
 */
export function serviceDate(epochMs, dayOffset = 0, timeZone = NETWORK_TIMEZONE) {
  const p = zonedParts(epochMs, timeZone);
  const date = new Date(Date.UTC(p.year, p.month - 1, p.day + dayOffset));
  return (
    String(date.getUTCFullYear()) +
    String(date.getUTCMonth() + 1).padStart(2, '0') +
    String(date.getUTCDate()).padStart(2, '0')
  );
}

/**
 * Epoch (seconds) of the "noon minus 12 h" reference of a GTFS service date.
 * @param {string} date YYYYMMDD
 */
export function serviceDayStart(date, timeZone = NETWORK_TIMEZONE) {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const day = Number(date.slice(6, 8));
  const noonAsUtc = Date.UTC(year, month - 1, day, 12);
  const noon = noonAsUtc - offsetMs(noonAsUtc, timeZone);
  return Math.round(noon / 1000) - 12 * 3600;
}

/**
 * Day of week of a service date, 0 = Monday ... 6 = Sunday (GTFS calendar order).
 * @param {string} date YYYYMMDD
 */
export function serviceWeekday(date) {
  const utc = new Date(
    Date.UTC(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8))),
  );
  return (utc.getUTCDay() + 6) % 7;
}

/**
 * Parse a GTFS time ("HH:MM:SS", hours may exceed 23) into seconds.
 * @returns {number|null}
 */
export function parseGtfsTime(value) {
  if (!value) return null;
  const match = /^(\d{1,3}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

/**
 * Local "HH:MM" of an instant, in the network time zone.
 * @param {number} epochSeconds
 */
export function formatClock(epochSeconds, timeZone = NETWORK_TIMEZONE) {
  const p = zonedParts(epochSeconds * 1000, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}
