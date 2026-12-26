import Link from "next/link";
import { redirect } from "next/navigation";
import Countdown from "@/components/Countdown";
import EventThumb from "@/components/EventThumb";
import Poster from "@/components/Poster";
import { db } from "@/lib/db";
import { requireContext } from "@/lib/auth";
import { dateOnly, greeting } from "@/lib/format";

export default async function Home() {
  const ctx = await requireContext();
  if (ctx.role === "GATE_STAFF") redirect("/scanner"); // gate staff only use the scanner

  const [events, totals, pending, eventCount, next] = await Promise.all([
    db.event.findMany({
      where: { organizationId: ctx.organizationId, startsAt: { gte: new Date(Date.now() - 86_400_000) } },
      orderBy: { startsAt: "asc" },
      take: 4,
      include: { ticketTypes: true },
    }),
    db.ticketType.aggregate({
      where: { event: { organizationId: ctx.organizationId } },
      _sum: { sold: true, quantity: true },
    }),
    db.registration.count({ where: { status: "PENDING_APPROVAL", event: { organizationId: ctx.organizationId } } }),
    db.event.count({ where: { organizationId: ctx.organizationId } }),
    db.event.findFirst({
      where: { organizationId: ctx.organizationId, startsAt: { gt: new Date() } },
      orderBy: { startsAt: "asc" },
    }),
  ]);
  const sold = totals._sum.sold ?? 0;
  const allocated = totals._sum.quantity ?? 0;

  return (
    <>
      <div className="row">
        <div>
          <div className="muted">{greeting()}</div>
          <h1 className="d">{ctx.userName}</h1>
          <div className="muted">{ctx.organizationName}</div>
        </div>
        <div className="avatar" aria-hidden="true" />
      </div>

      <Poster>
        <div className="poster-label">Tickets sold</div>
        <div className="poster-big d">{sold}</div>
        <div className="poster-label">
          {eventCount === 0 ? "Create your first event to start selling" : `of ${allocated} across ${eventCount} ${eventCount === 1 ? "event" : "events"}`}
        </div>
      </Poster>

      {next && (
        <Link href={`/dashboard/events/${next.id}`} className="card next">
          <div className="event-row">
            <EventThumb cover={next.coverImageUrl} size={52} />
            <div className="event-row-main">
              <span className="muted small">Next up</span>
              <b>{next.name}</b>
              <div className="muted small">{next.city} · {dateOnly(next.startsAt, next.timezone)}</div>
            </div>
          </div>
          <Countdown to={next.startsAt.toISOString()} />
        </Link>
      )}

      <div className="tiles">
        <Link href="/dashboard/events/new" className="tile"><b>+</b><span>Create</span></Link>
        <Link href="/dashboard/events" className="tile"><b>≡</b><span>Events</span></Link>
        <div className="tile soon" aria-disabled="true"><b>↗</b><span>Invites</span><small>Soon</small></div>
        <div className="tile soon" aria-disabled="true"><b>↓</b><span>Export</span><small>Soon</small></div>
      </div>

      <div className="row">
        <h2 className="d">Your events</h2>
        {eventCount > 0 && <Link href="/dashboard/events" className="link">See all</Link>}
      </div>

      {events.length === 0 ? (
        <div className="card empty">
          <h3>No events yet</h3>
          <p className="muted">Pick a type, add the details and set up tickets in a few minutes.</p>
          <Link href="/dashboard/events/new" className="btn">Create your first event</Link>
        </div>
      ) : (
        events.map((e) => {
          const cap = e.ticketTypes.reduce((n, t) => n + t.quantity, 0);
          const s = e.ticketTypes.reduce((n, t) => n + t.sold, 0);
          return (
            <Link key={e.id} href={`/dashboard/events/${e.id}`} className="card sm event-row">
              <EventThumb cover={e.coverImageUrl} />
              <div className="event-row-main">
                <div className="row"><b>{e.name}</b><span className="small"><b>{s} / {cap}</b></span></div>
                <div className="muted small">{e.city} · {dateOnly(e.startsAt, e.timezone)}</div>
                <div className="bar"><i style={{ width: `${cap ? Math.min(100, (s / cap) * 100) : 0}%` }} /></div>
              </div>
            </Link>
          );
        })
      )}

      {pending > 0 && (
        <Link href="/dashboard/guests" className="card sm row">
          <div><b>{pending} {pending === 1 ? "approval" : "approvals"} waiting</b><div className="muted small">Guests asking to attend</div></div>
          <span className="chip go">Review</span>
        </Link>
      )}
    </>
  );
}
