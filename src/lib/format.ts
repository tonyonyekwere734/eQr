const DEFAULT_TZ = "Africa/Lagos";

// Amounts are stored in minor units (kobo, cents). Assumes a currency with 2 decimal places.
export function money(minor: number, currency = "NGN") {
  if (minor === 0) return "Free";
  const whole = minor % 100 === 0;
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency,
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(minor / 100);
}

// Event times are always shown in the event's own time zone
export function dateTime(d: Date, tz = DEFAULT_TZ) {
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: tz }).format(d);
}

export function dateOnly(d: Date, tz = DEFAULT_TZ) {
  return new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: tz }).format(d);
}

export function timeOnly(d: Date, tz = DEFAULT_TZ) {
  return new Intl.DateTimeFormat("en-NG", { timeStyle: "short", timeZone: tz }).format(d);
}

// "WAT", "GMT", "EST"... (falls back to the zone id)
export function zoneLabel(tz = DEFAULT_TZ) {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: tz, timeZoneName: "short" }).formatToParts(new Date()).find((p) => p.type === "timeZoneName")?.value ?? tz;
  } catch {
    return tz;
  }
}

// For the date badge on event pages: SAT / 21 / JUN
export function dateParts(d: Date, tz = DEFAULT_TZ) {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: tz }).format(d);
  return { weekday: f({ weekday: "short" }).toUpperCase(), day: f({ day: "numeric" }), month: f({ month: "short" }).toUpperCase() };
}

export function greeting() {
  const h = Number(new Intl.DateTimeFormat("en-GB", { hour: "2-digit", hour12: false, timeZone: DEFAULT_TZ }).format(new Date()));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
