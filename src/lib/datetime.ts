// Small helpers for the date and time pickers. Nothing here depends on the current time,
// so an organizer can pick any hour and minute on any day.
export type Period = "AM" | "PM";
const pad = (n: number) => String(n).padStart(2, "0");

export function to24(hour12: number, period: Period) {
  return (hour12 % 12) + (period === "PM" ? 12 : 0);
}
export function from24(hour24: number): { hour12: number; period: Period } {
  return { hour12: hour24 % 12 === 0 ? 12 : hour24 % 12, period: hour24 >= 12 ? "PM" : "AM" };
}

// "7", "05", "PM" -> "19:05". Anything incomplete -> "".
export function buildTime(hour: string, minute: string, period: string) {
  const h = Number(hour), m = Number(minute);
  if (!hour || !minute || (period !== "AM" && period !== "PM")) return "";
  if (!Number.isInteger(h) || h < 1 || h > 12 || !Number.isInteger(m) || m < 0 || m > 59) return "";
  return `${pad(to24(h, period))}:${pad(m)}`;
}

// "19:05" -> { hour: "7", minute: "05", period: "PM" }
export function parseTime(time: string) {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return { hour: "", minute: "", period: "" };
  const { hour12, period } = from24(Number(m[1]));
  return { hour: String(hour12), minute: m[2], period };
}

export function joinLocal(date: string, time: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) ? `${date}T${time}` : "";
}

export function addDays(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Doors are chosen as a time of day. If that time is later than the start time, doors opened the evening
// before (for example a 12:30 AM show with doors at 10:00 PM).
export function doorsLocal(startLocal: string, doorsTime: string) {
  if (!startLocal || !/^\d{2}:\d{2}$/.test(doorsTime)) return "";
  const [date, time] = startLocal.split("T");
  return `${doorsTime > time ? addDays(date, -1) : date}T${doorsTime}`;
}

export function describeTime(time: string) {
  const p = parseTime(time);
  return p.hour ? `${p.hour}:${p.minute} ${p.period}` : "";
}
