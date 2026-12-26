import { dateParts } from "@/lib/format";

export default function DateBadge({ date, tz }: { date: Date; tz: string }) {
  const p = dateParts(date, tz);
  return (
    <div className="date-badge" aria-hidden="true">
      <span>{p.weekday}</span>
      <b>{p.day}</b>
      <span>{p.month}</span>
    </div>
  );
}
