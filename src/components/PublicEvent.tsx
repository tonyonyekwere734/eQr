import DateBadge from "@/components/DateBadge";
import Hero from "@/components/Hero";
import RegisterForm from "@/components/RegisterForm";
import { dateTime, money, zoneLabel } from "@/lib/format";
import type { PublicEventData } from "@/lib/publicEvent";

export default function PublicEvent({
  event, inviteCode, forceApproval = false,
}: { event: PublicEventData; inviteCode?: string; forceApproval?: boolean }) {
  const tz = event.timezone;
  const tiers = event.ticketTypes.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    priceLabel: money(t.priceMinor, event.currency),
    free: t.priceMinor === 0,
    remaining: Math.max(0, t.quantity - t.sold - t.reserved),
  }));
  const approval = event.registrationMode === "APPROVAL" || forceApproval;

  return (
    <main className="screen public">
      <Hero cover={event.coverImageUrl} height={360} radius={32} badge={<DateBadge date={event.startsAt} tz={tz} />}>
        <span className="chip dark">{event.category.name}{event.series ? ` · ${event.series.name}` : ""}</span>
        <h1 className="poster-title d hero-title">{event.name}</h1>
        <div className="poster-label">Hosted by {event.organization.name}</div>
      </Hero>

      <div className="card facts">
        <div><span className="muted small">Date</span><b>{dateTime(event.startsAt, tz)} · {zoneLabel(tz)}</b></div>
        {event.doorsAt && <div><span className="muted small">Doors open</span><b>{dateTime(event.doorsAt, tz)}</b></div>}
        <div><span className="muted small">Venue</span><b>{event.venue}, {event.city}</b></div>
      </div>

      {approval && <p className="muted small">Entry is by approval. The organizer reviews every request.</p>}

      <RegisterForm eventId={event.id} inviteCode={inviteCode} tiers={tiers} approval={approval} />
    </main>
  );
}
