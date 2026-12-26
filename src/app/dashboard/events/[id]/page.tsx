import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import CopyLink from "@/components/CopyLink";
import DateBadge from "@/components/DateBadge";
import Hero from "@/components/Hero";
import InviteManager from "@/components/InviteManager";
import StatusButton from "@/components/StatusButton";
import EventEditor from "@/components/EventEditor";
import TicketManager from "@/components/TicketManager";
import DeleteDraft from "@/components/DeleteDraft";
import { has } from "@/lib/permissions";
import { utcToZonedParts } from "@/lib/zonedParts";
import { EVENT_FIELD_LABELS } from "@/modules/events/rules";
import { listTicketCategories } from "@/modules/tickets/categories";
import { db } from "@/lib/db";
import { requireContext } from "@/lib/auth";
import { dateTime, money, zoneLabel } from "@/lib/format";

export default async function EventDetail({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await requireContext();
  if (ctx.role === "GATE_STAFF") redirect("/scanner"); // gate staff only use the scanner
  // Always scoped to the organizer: one tenant can never open another's event
  const event = await db.event.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: {
      category: true,
      series: true,
      ticketTypes: { orderBy: { priceMinor: "desc" } },
      inviteLinks: { orderBy: { createdAt: "desc" } },
    },
  });
  if (!event) notFound();

  const [confirmed, pending] = await Promise.all([
    db.registration.count({ where: { eventId: id, status: { in: ["CONFIRMED", "AWAITING_PAYMENT"] } } }),
    db.registration.count({ where: { eventId: id, status: "PENDING_APPROVAL" } }),
  ]);
  const published = event.status === "PUBLISHED";
  const actor = {
    role: ctx.role,
    status: "ACTIVE" as const,
    isPrimary: false,
    grants: [],
  };
  const canManage = has(actor, "events.manage", id);
  const canTickets = has(actor, "tickets.manage", id);
  const tz = event.timezone;
  const start = utcToZonedParts(event.startsAt, tz);
  const doors = event.doorsAt ? utcToZonedParts(event.doorsAt, tz) : null;
  const [changes, catalogue] = await Promise.all([
    published ? db.eventChange.findMany({ where: { eventId: id }, orderBy: { createdAt: "desc" }, take: 50 }) : Promise.resolve([]),
    canTickets ? listTicketCategories(ctx.organizationId) : Promise.resolve([]),
  ]);
  const actors = await db.user.findMany({ where: { id: { in: [...new Set(changes.map((c) => c.actorId).filter((v): v is string => !!v))] } }, select: { id: true, name: true } });
  const actorName = new Map(actors.map((u) => [u.id, u.name] as [string, string]));
  const usedCategories = new Set(event.ticketTypes.map((t) => t.categoryId));
  const showValue = (field: string, v: unknown) => {
    if (v === null || v === undefined || v === "") return "(empty)";
    if (field === "startsAt" || field === "doorsAt") return dateTime(new Date(String(v)), tz);
    if (field === "description" || field === "coverImageUrl") return "updated";
    return String(v);
  };

  return (
    <>
      <Link href="/dashboard/events" className="link">← All events</Link>
      <Hero cover={event.coverImageUrl} height={280} radius={28} badge={<DateBadge date={event.startsAt} tz={tz} />}>
        <span className="chip dark">{event.category.name}{event.series ? ` · ${event.series.name}` : ""}</span>
        <h1 className="poster-title d">{event.name}</h1>
        <div className="poster-label">{event.city} · {event.venue}</div>
      </Hero>

      {canManage && !published && <StatusButton eventId={event.id} />}

      {published && (
        <div className="card sm stack">
          <b>Public page</b>
          <div className="muted small">Share this link, or make invite links below for specific groups.</div>
          <div className="pair">
            <CopyLink path={`/e/${event.slug}`} />
            <Link href={`/e/${event.slug}`} target="_blank" className="btn ghost sm-btn">Open</Link>
          </div>
        </div>
      )}

      <div className="tiles">
        <div className="tile"><b>{confirmed}</b><span>Registered</span></div>
        <Link href="/dashboard/guests" className="tile"><b>{pending}</b><span>Pending</span></Link>
      </div>

      <div className="card facts">
        <div><span className="muted small">Starts</span><b>{dateTime(event.startsAt, tz)} · {zoneLabel(tz)}</b></div>
        {event.doorsAt && <div><span className="muted small">Doors</span><b>{dateTime(event.doorsAt, tz)}</b></div>}
        <div><span className="muted small">Capacity</span><b>{event.capacity}</b></div>
        <div><span className="muted small">Registration</span><b>{event.registrationMode === "OPEN" ? "Open" : "Needs approval"}</b></div>
        <div><span className="muted small">Status</span><b>{published ? "Published" : "Draft"}</b></div>
      </div>

      <h2 className="d">Tickets</h2>
      {canTickets ? (
        <TicketManager
          eventId={event.id}
          published={published}
          tickets={event.ticketTypes.map((t) => ({ id: t.id, name: t.name, priceMinor: t.priceMinor, quantity: t.quantity, sold: t.sold, reserved: t.reserved, salesState: t.salesState }))}
          categories={catalogue.filter((c) => !usedCategories.has(c.id)).map((c) => ({ id: c.id, name: c.name }))}
        />
      ) : (
        event.ticketTypes.map((t) => (
          <div key={t.id} className="card sm row">
            <div>
              <b>{t.name}</b>
              {t.description && <div className="muted small">{t.description}</div>}
              <div className="muted small">{t.sold} of {t.quantity} sold</div>
            </div>
            <b className="price">{money(t.priceMinor, event.currency)}</b>
          </div>
        ))
      )}
      <p className="muted small">Paid tickets are listed on the public page, but online payment is not switched on yet. Free tickets work now.</p>

      {canManage && (
        <>
          <h2 className="d">Edit event</h2>
          <EventEditor
            eventId={event.id}
            published={published}
            initial={{
              name: event.name, description: event.description ?? "", city: event.city, venue: event.venue,
              date: start.date, time: start.time, doorsTime: doors ? doors.time : "", timezone: tz, capacity: event.capacity,
            }}
          />
          {!event.publishedAt && event.status === "DRAFT" && <DeleteDraft eventId={event.id} />}
        </>
      )}

      {published && changes.length > 0 && (
        <>
          <h2 className="d">Change history</h2>
          {changes.map((c) => (
            <div key={c.id} className="card sm stack">
              <b>{EVENT_FIELD_LABELS[c.field as keyof typeof EVENT_FIELD_LABELS] ?? c.field}</b>
              <div className="small">{showValue(c.field, c.oldValue)} → {showValue(c.field, c.newValue)}</div>
              <div className="muted small">{dateTime(c.createdAt, tz)} · {c.actorId ? actorName.get(c.actorId) ?? "Team member" : "System"}</div>
            </div>
          ))}
        </>
      )}

      {canManage && (
        <>
          <h2 className="d">Invite links</h2>
          <InviteManager
            eventId={event.id}
            links={event.inviteLinks.map((l) => ({
              id: l.id, label: l.label, code: l.code, active: l.active,
              forceApproval: l.forceApproval, maxUses: l.maxUses, uses: l.usedCount,
              expiresAt: l.expiresAt ? dateTime(l.expiresAt, tz) : null,
            }))}
          />
        </>
      )}
    </>
  );
}
