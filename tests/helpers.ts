import { randomBytes } from "node:crypto";
import { db } from "@/lib/db";
import { admissionCredential, sha256Hex } from "@/lib/ticket";
import { registerForEvent } from "@/modules/registrations/register";
import { slugify } from "@/lib/ticketCatalogue";

export async function resetDb() {
  if (!process.env.TEST_DATABASE_URL) {
    throw new Error("Database tests need TEST_DATABASE_URL in .env.test (see .env.test.example).");
  }
  // EventCategory is reference data and is kept
  await db.$executeRawUnsafe(
    `TRUNCATE TABLE "InventoryLedger","ReconciliationFinding","Scan","Ticket","Payment","Order","WebhookEvent","Registration","InviteLink","TicketType","Event","Series","Attendee","AuditLog","Session","Member","Organization","User" RESTART IDENTITY CASCADE`,
  );
}

export const category = () =>
  db.eventCategory.upsert({ where: { slug: "concert" }, update: {}, create: { slug: "concert", name: "Concert" } });

export const makeOrg = (name = "Test Org") => db.organization.create({ data: { name } });

export async function makeMember(organizationId: string, role: "OWNER" | "MANAGER" | "GATE_STAFF" = "OWNER") {
  const user = await db.user.create({ data: { email: `${randomBytes(4).toString("hex")}@example.com`, passwordHash: "x", name: "Staff" } });
  const member = await db.member.create({ data: { organizationId, userId: user.id, role } });
  return { user, member, ctx: { organizationId, memberId: member.id, userId: user.id } };
}

export async function makeEvent(
  organizationId: string,
  o: { capacity?: number; registrationMode?: "OPEN" | "APPROVAL"; status?: "DRAFT" | "PUBLISHED" } = {},
) {
  const cat = await category();
  return db.event.create({
    data: {
      organizationId,
      categoryId: cat.id,
      name: "Test Event",
      slug: `test-${randomBytes(4).toString("hex")}`,
      city: "Lagos",
      venue: "Test Hall",
      startsAt: new Date(Date.now() + 7 * 86_400_000),
      capacity: o.capacity ?? 100,
      status: o.status ?? "PUBLISHED",
      registrationMode: o.registrationMode ?? "OPEN",
    },
  });
}

export const makeTicketType = (eventId: string, o: { quantity?: number; priceMinor?: number } = {}) =>
  db.ticketType.create({ data: { eventId, name: "Regular", quantity: o.quantity ?? 50, priceMinor: o.priceMinor ?? 0 } });

export const makeInvite = (
  eventId: string,
  o: { maxUses?: number; active?: boolean; expiresAt?: Date; forceApproval?: boolean } = {},
) =>
  db.inviteLink.create({
    data: {
      eventId,
      label: "Test link",
      code: randomBytes(5).toString("hex"),
      maxUses: o.maxUses ?? null,
      active: o.active ?? true,
      expiresAt: o.expiresAt ?? null,
      forceApproval: o.forceApproval ?? false,
    },
  });

let counter = 0;
export const guest = (extra: { email?: string; name?: string } = {}) => ({
  name: extra.name ?? "Guest",
  email: extra.email ?? `guest${++counter}-${randomBytes(3).toString("hex")}@example.com`,
  consent: false,
});

// Registers a guest for a free ticket. Returns everything a test needs, including the QR credential
// (which the database never stores) and its hash (which is what the gate and the database know).
export async function issueTicketFor(eventId: string, ticketTypeId: string) {
  const r = await registerForEvent({ eventId, ticketTypeId, ...guest() });
  if (!r.ok || r.status !== "CONFIRMED") throw new Error("Test setup failed: could not issue a ticket");
  const reg = await db.registration.findFirstOrThrow({ where: { retrievalHash: sha256Hex(r.token) }, include: { tickets: true } });
  const ticket = reg.tickets[0];
  const credential = admissionCredential(ticket.id, ticket.credentialVersion);
  return {
    retrievalToken: r.token,
    registrationId: reg.id,
    ticketId: ticket.id,
    displayCode: ticket.displayCode,
    credential,
    hash: sha256Hex(credential),
  };
}

// A standard (platform) ticket type, like the seed creates
export const ticketCategory = (name = "General Admission") =>
  db.ticketCategory.upsert({
    where: { slug: slugify(name) },
    update: {},
    create: { slug: slugify(name), name, group: "Admission", status: "APPROVED" },
  });
