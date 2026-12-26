// Time zone handling without a library. Times are typed as wall-clock time in the EVENT'S zone
// ("7:00 PM in Lagos") and stored as an exact instant. Display always uses the event's zone.

export const COMMON_TIMEZONES: { id: string; label: string }[] = [
  { id: "Africa/Lagos", label: "Lagos (WAT)" },
  { id: "Africa/Accra", label: "Accra (GMT)" },
  { id: "Africa/Abidjan", label: "Abidjan (GMT)" },
  { id: "Africa/Nairobi", label: "Nairobi (EAT)" },
  { id: "Africa/Johannesburg", label: "Johannesburg (SAST)" },
  { id: "Africa/Cairo", label: "Cairo" },
  { id: "Africa/Casablanca", label: "Casablanca" },
  { id: "Europe/London", label: "London" },
  { id: "Europe/Paris", label: "Paris, Berlin, Madrid" },
  { id: "Asia/Dubai", label: "Dubai (GST)" },
  { id: "Asia/Kolkata", label: "India (IST)" },
  { id: "Asia/Singapore", label: "Singapore" },
  { id: "Asia/Tokyo", label: "Tokyo" },
  { id: "Australia/Sydney", label: "Sydney" },
  { id: "America/New_York", label: "New York (Eastern)" },
  { id: "America/Chicago", label: "Chicago (Central)" },
  { id: "America/Los_Angeles", label: "Los Angeles (Pacific)" },
  { id: "America/Toronto", label: "Toronto" },
  { id: "UTC", label: "UTC" },
];

export function isValidTimeZone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// How far the zone is ahead of UTC at a given instant, in milliseconds
function offsetMs(utcMs: number, tz: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(utcMs));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  return wall - Math.floor(utcMs / 1000) * 1000;
}

// "2026-12-10T17:00" in Africa/Lagos -> the exact moment (16:00 UTC)
export function zonedLocalToUtc(local: string, tz: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local);
  if (!m || !isValidTimeZone(tz)) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  let utc = wall - offsetMs(wall, tz);
  utc = wall - offsetMs(utc, tz); // second pass settles daylight-saving boundaries
  const result = new Date(utc);
  return Number.isNaN(result.getTime()) ? null : result;
}
