import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { guest, issueTicketFor, makeEvent, makeInvite, makeOrg, makeTicketType, resetDb } from "./helpers";
import { registerForEvent } from "@/modules/registrations/register";

beforeEach(resetDb);

// These go around the application code on purpose: the database must refuse bad data by itself.
describe("database integrity rules", () => {
  it("refuses overselling and negative stock", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id, { quantity: 5 });
    await expect(db.$executeRaw`UPDATE "TicketType" SET "sold" = 6 WHERE "id" = ${tt.id}`).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "TicketType" SET "sold" = -1 WHERE "id" = ${tt.id}`).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "TicketType" SET "sold" = 3, "reserved" = 3 WHERE "id" = ${tt.id}`).rejects.toThrow();
  });

  it("refuses an invitation link used beyond its limit", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const link = await makeInvite(ev.id, { maxUses: 2 });
    await expect(db.$executeRaw`UPDATE "InviteLink" SET "usedCount" = 3 WHERE "id" = ${link.id}`).rejects.toThrow();
  });

  it("refuses a checked-in ticket without a check-in time", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);
    const { displayCode } = await issueTicketFor(ev.id, tt.id);
    await expect(db.$executeRaw`UPDATE "Ticket" SET "status" = 'CHECKED_IN' WHERE "displayCode" = ${displayCode}`).rejects.toThrow();
  });

  it("refuses a ticket that points at another event's registration or ticket type", async () => {
    const org = await makeOrg();
    const a = await makeEvent(org.id);
    const b = await makeEvent(org.id);
    const ttA = await makeTicketType(a.id);
    const ttB = await makeTicketType(b.id);
    const r = await registerForEvent({ eventId: a.id, ticketTypeId: ttA.id, ...guest() });
    expect(r.ok).toBe(true);
    const reg = await db.registration.findFirstOrThrow();

    // ticket says event B, registration belongs to event A
    await expect(
      db.ticket.create({ data: { eventId: b.id, registrationId: reg.id, ticketTypeId: ttB.id, admissionHash: "hash-x", displayCode: "TKT-XXXX-0001" } }),
    ).rejects.toThrow();
    // ticket type from event B for a registration of event A
    await expect(
      db.ticket.create({ data: { eventId: a.id, registrationId: reg.id, ticketTypeId: ttB.id, admissionHash: "hash-y", displayCode: "TKT-XXXX-0002" } }),
    ).rejects.toThrow();
  });

  it("allows only one registration per attendee per event", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);
    await registerForEvent({ eventId: ev.id, ticketTypeId: tt.id, ...guest({ email: "one@example.com" }) });
    const reg = await db.registration.findFirstOrThrow();
    await expect(
      db.registration.create({ data: { eventId: ev.id, attendeeId: reg.attendeeId, ticketTypeId: tt.id, status: "CONFIRMED" } }),
    ).rejects.toThrow();
  });
});
