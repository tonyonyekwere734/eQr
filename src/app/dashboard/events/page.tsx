import Link from "next/link";
import { redirect } from "next/navigation";
import EventThumb from "@/components/EventThumb";
import { db } from "@/lib/db";
import { requireContext } from "@/lib/auth";
import { dateOnly } from "@/lib/format";

export default async function EventsPage() {
  const ctx = await requireContext();
  if (ctx.role === "GATE_STAFF") redirect("/scanner"); // gate staff only use the scanner
  const events = await db.event.findMany({
    where: { organizationId: ctx.organizationId },
    orderBy: { startsAt: "asc" },
    include: { ticketTypes: true, category: true, series: true },
  });

  return (
    <>
      <div className="row">
        <h1 className="d">Events</h1>
        <Link href="/dashboard/events/new" className="fab" aria-label="Create event">+</Link>
      </div>

      {events.length === 0 ? (
        <div className="card empty">
          <h3>No events yet</h3>
          <p className="muted">Your events will be listed here.</p>
          <Link href="/dashboard/events/new" className="btn">Create event</Link>
        </div>
      ) : (
        events.map((e) => {
          const cap = e.ticketTypes.reduce((n, t) => n + t.quantity, 0);
          const s = e.ticketTypes.reduce((n, t) => n + t.sold, 0);
          return (
            <Link key={e.id} href={`/dashboard/events/${e.id}`} className="card event-row">
              <EventThumb cover={e.coverImageUrl} size={72} />
              <div className="event-row-main">
                <div className="row">
                  <b>{e.name}</b>
                  <span className={e.status === "PUBLISHED" ? "chip ok" : "chip"}>{e.status === "PUBLISHED" ? "Published" : "Draft"}</span>
                </div>
                <div className="muted small">{e.category.name}{e.series ? ` · ${e.series.name}` : ""}</div>
                <div className="muted small">{e.city} · {dateOnly(e.startsAt, e.timezone)}</div>
                <div className="bar"><i style={{ width: `${cap ? Math.min(100, (s / cap) * 100) : 0}%` }} /></div>
                <div className="muted small">{s} of {cap} tickets sold</div>
              </div>
            </Link>
          );
        })
      )}
    </>
  );
}
