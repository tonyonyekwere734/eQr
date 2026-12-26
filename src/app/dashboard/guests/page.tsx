import { redirect } from "next/navigation";
import DecisionButtons from "@/components/DecisionButtons";
import TicketLinkButton from "@/components/TicketLinkButton";
import { db } from "@/lib/db";
import { requireContext } from "@/lib/auth";
import { dateOnly } from "@/lib/format";

export default async function GuestsPage() {
  const ctx = await requireContext();
  if (ctx.role === "GATE_STAFF") redirect("/scanner"); // gate staff only use the scanner
  const [pending, recent] = await Promise.all([
    db.registration.findMany({
      where: { status: "PENDING_APPROVAL", event: { organizationId: ctx.organizationId } },
      orderBy: { createdAt: "asc" },
      include: { attendee: true, event: true, ticketType: true },
    }),
    db.registration.findMany({
      where: { status: { in: ["CONFIRMED", "AWAITING_PAYMENT"] }, event: { organizationId: ctx.organizationId } },
      orderBy: { createdAt: "desc" },
      take: 30,
      include: { attendee: true, event: true, ticketType: true },
    }),
  ]);

  return (
    <>
      <h1 className="d">Guests</h1>

      {pending.length > 0 && (
        <>
          <div className="row">
            <h2 className="d">Approvals</h2>
            <span className="chip go">{pending.length} pending</span>
          </div>
          {pending.map((r) => (
            <div key={r.id} className="card stack">
              <div className="guest">
                <div className="avatar sm" aria-hidden="true" />
                <div>
                  <b>{r.attendee.name}</b>
                  <div className="muted small">{r.event.name} · {r.ticketType.name}</div>
                  <div className="muted small">{r.attendee.email}{r.attendee.phone ? ` · ${r.attendee.phone}` : ""}</div>
                </div>
              </div>
              <DecisionButtons id={r.id} />
            </div>
          ))}
        </>
      )}

      <h2 className="d">Registered</h2>
      {recent.length === 0 ? (
        <div className="card empty">
          <h3>No guests yet</h3>
          <p className="muted">People who register for your events will show up here.</p>
        </div>
      ) : (
        recent.map((r) => (
          <div key={r.id} className="guest-row stack-sm">
            <div className="row">
              <div className="guest">
                <div className="avatar sm" aria-hidden="true" />
                <div>
                  <b>{r.attendee.name}</b>
                  <div className="muted small">{r.event.name} · {r.ticketType.name} · {dateOnly(r.createdAt)}</div>
                </div>
              </div>
              <span className={r.status === "CONFIRMED" ? "chip ok" : "chip warn"}>{r.status === "CONFIRMED" ? "Confirmed" : "Awaiting payment"}</span>
            </div>
            {r.status === "CONFIRMED" && <TicketLinkButton registrationId={r.id} />}
          </div>
        ))
      )}
    </>
  );
}
