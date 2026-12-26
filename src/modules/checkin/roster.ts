import { db } from "@/lib/db";

// What a gate phone keeps for offline use. Deliberately minimal:
//  h = hash of the QR credential (the credential itself cannot be recovered from it)
//  c = printed display code, n = name, y = ticket type, s = V valid / C checked in / X void, a = check-in time
export type RosterEntry = { h: string; c: string; n: string; y: string; s: "V" | "C" | "X"; a?: string };

const KEEP_AFTER_START_MS = 36 * 3600_000;
const MIN_LIFETIME_MS = 12 * 3600_000;

export async function buildRoster(ctx: { organizationId: string }, eventId: string) {
  const event = await db.event.findFirst({ where: { id: eventId, organizationId: ctx.organizationId }, select: { id: true, startsAt: true } });
  if (!event) return null;
  const tickets = await db.ticket.findMany({
    where: { eventId },
    take: 20000,
    include: { ticketType: true, registration: { include: { attendee: true } } },
  });
  const now = Date.now();
  // The phone deletes its copy after this time
  const expiresAt = new Date(Math.max(event.startsAt.getTime() + KEEP_AFTER_START_MS, now + MIN_LIFETIME_MS));
  return {
    generatedAt: new Date(now).toISOString(),
    expiresAt: expiresAt.toISOString(),
    tickets: tickets.map<RosterEntry>((t) => ({
      h: t.admissionHash,
      c: t.displayCode,
      n: t.registration.attendee.name,
      y: t.ticketType.name,
      s: t.status === "VALID" ? "V" : t.status === "CHECKED_IN" ? "C" : "X",
      a: t.checkedInAt?.toISOString(),
    })),
  };
}

export async function listScannableEvents(ctx: { organizationId: string }) {
  const since = new Date(Date.now() - 36 * 3600_000);
  const events = await db.event.findMany({
    where: { organizationId: ctx.organizationId, status: "PUBLISHED", startsAt: { gte: since } },
    orderBy: { startsAt: "asc" },
    take: 20,
  });
  return events.map((e) => ({ id: e.id, name: e.name, city: e.city, startsAt: e.startsAt.toISOString(), timezone: e.timezone }));
}
