import { Prisma } from "../../generated/prisma/client";
import { db } from "@/lib/db";
import { dateTime } from "@/lib/format";
import { normalizeEmail, normalizePhone } from "@/lib/identifier";
import { sendMail } from "@/lib/mail";
import { ticketIssuedMail } from "@/lib/eventMail";
import { issueTicket, rotateRetrievalToken } from "@/lib/ticket";
import {
  MAX_LINES_PER_REQUEST, availabilityProblem, checkOrderLimits, duplicateRecipient, expiryAction, reservationExpiry, type Recipient,
} from "@/modules/orders/rules";
import { reconcileEvent } from "@/modules/orders/reconcile";

export class OrderError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

type Tx = Prisma.TransactionClient;
const TX = { timeout: 20_000, maxWait: 10_000 };

// All orders for one event are handled one at a time, so the last ticket can never be sold twice.
const lockEvent = (tx: Tx, id: string) => tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${id} FOR UPDATE`;

export type ReserveInput = {
  eventId: string;
  buyer: { name: string; email: string; phone?: string | null; consent?: boolean; userId?: string | null };
  lines: { ticketTypeId: string; recipient: { name: string; email: string; phone?: string | null } }[];
};
export type ReserveResult = {
  orderId: string;
  status: "RESERVED" | "PAID";
  totalMinor: number;
  currency: string;
  expiresAt: Date;
  // Paid immediately (free orders): the ticket page path for each recipient
  tickets: { email: string; path: string }[];
};

type Issued = { email: string; name: string; token: string };

function cleanPerson(p: { name: string; email: string; phone?: string | null }, who: string): Recipient {
  const name = p.name.trim().replace(/\s+/g, " ");
  const email = normalizeEmail(p.email);
  if (name.length < 2 || name.length > 80) throw new OrderError("INVALID", `Enter ${who}'s name.`);
  if (!email) throw new OrderError("INVALID", `Enter a valid email address for ${who}.`);
  let phone: string | null = null;
  if (p.phone?.trim()) {
    phone = normalizePhone(p.phone);
    if (!phone) throw new OrderError("INVALID", `Enter a valid phone number for ${who}.`);
  }
  return { name, email, phone };
}

// ---------- Reserving ----------

export async function reserveOrder(input: ReserveInput, baseUrl: string): Promise<ReserveResult> {
  if (input.lines.length < 1) throw new OrderError("INVALID", "Choose at least one ticket.");
  if (input.lines.length > MAX_LINES_PER_REQUEST) throw new OrderError("INVALID", "That is too many tickets for one request.");
  const buyer = cleanPerson(input.buyer, "the buyer");
  const lines = input.lines.map((l, i) => ({ ticketTypeId: l.ticketTypeId, recipient: cleanPerson(l.recipient, `ticket ${i + 1}'s holder`) }));
  const dup = duplicateRecipient(lines.map((l) => l.recipient));
  if (dup) throw new OrderError("DUPLICATE_RECIPIENT", `Each ticket needs a different person. ${dup} appears more than once.`);

  const event = await db.event.findFirst({ where: { id: input.eventId, status: "PUBLISHED" } });
  if (!event) throw new OrderError("NOT_AVAILABLE", "This event is not available.", 404);
  const now = new Date();
  if (event.startsAt < now) throw new OrderError("CLOSED", "Registration for this event has closed.");

  const issued: Issued[] = [];
  const result = await db.$transaction(async (tx) => {
    await lockEvent(tx, event.id);
    const stock = await tx.ticketType.findMany({ where: { eventId: event.id } });
    const byId = new Map(stock.map((t) => [t.id, t] as [string, (typeof stock)[number]]));

    const wanted = new Map<string, number>();
    const perType = new Map<string, { name: string; count: number; maxPerOrder: number | null }>();
    for (const l of lines) {
      const t = byId.get(l.ticketTypeId);
      if (!t) throw new OrderError("NOT_AVAILABLE", "One of those tickets is not available.", 404);
      if (t.salesOpenAt && t.salesOpenAt > now) throw new OrderError("CLOSED", `Sales for ${t.name} have not opened yet.`);
      if (t.salesCloseAt && t.salesCloseAt < now) throw new OrderError("CLOSED", `Sales for ${t.name} have closed.`);
      if (t.salesState !== "OPEN") throw new OrderError("CLOSED", `${t.name} is not available right now.`);
      wanted.set(t.id, (wanted.get(t.id) ?? 0) + 1);
      perType.set(t.id, { name: t.name, count: wanted.get(t.id)!, maxPerOrder: t.maxPerOrder });
    }
    const limit = checkOrderLimits(perType, event.maxTicketsPerOrder);
    if (limit) throw new OrderError("ORDER_LIMIT", limit);
    const problem = availabilityProblem(event.capacity, stock, wanted);
    if (problem) throw new OrderError("SOLD_OUT", problem, 409);

    const subtotal = lines.reduce((n, l) => n + byId.get(l.ticketTypeId)!.priceMinor, 0);
    if (subtotal > 0 && !input.buyer.userId) throw new OrderError("ACCOUNT_REQUIRED", "Sign in to buy paid tickets.", 401);

    const buyerAttendee = await upsertAttendee(tx, event.organizationId, buyer, !!input.buyer.consent);

    // One person, one ticket per event: decide for each recipient whether to create, reuse or consume a registration
    const plan: { reg: string | null; attendeeId: string; typeId: string }[] = [];
    for (const l of lines) {
      const t = byId.get(l.ticketTypeId)!;
      const found = await tx.attendee.findFirst({ where: { organizationId: event.organizationId, email: l.recipient.email } });
      let phone = l.recipient.phone;
      if (phone) {
        const owner = await tx.attendee.findFirst({ where: { organizationId: event.organizationId, phone } });
        if (owner && owner.id !== found?.id) {
          const held = await tx.registration.findFirst({ where: { eventId: event.id, attendeeId: owner.id, status: { notIn: ["CANCELLED"] } } });
          if (held) throw new OrderError("ALREADY", `The phone number ${phone} already has a ticket for this event.`, 409);
          phone = null; // belongs to someone else; do not attach it to this person
        }
      }
      const attendee = found
        ? (phone && !found.phone ? await tx.attendee.update({ where: { id: found.id }, data: { phone } }) : found) // a buyer never renames someone else's record
        : await tx.attendee.create({ data: { organizationId: event.organizationId, name: l.recipient.name, email: l.recipient.email, phone } });
      const reg = await tx.registration.findUnique({ where: { eventId_attendeeId: { eventId: event.id, attendeeId: attendee.id } } });

      if (reg?.status === "DECLINED") throw new OrderError("DECLINED", `${l.recipient.email} was declined for this event.`, 409);
      if (t.requiresApproval) {
        // The organizer must have approved this person for this ticket before it can be bought
        const ok = reg && reg.status === "APPROVED" && reg.ticketTypeId === t.id && !reg.orderId;
        if (!ok) {
          const pending = reg && reg.status === "PENDING_APPROVAL";
          throw new OrderError("NEEDS_APPROVAL", pending
            ? `${l.recipient.email} is still waiting for the organizer's approval.`
            : `${l.recipient.email} must be approved by the organizer before buying ${t.name}.`, 403);
        }
        plan.push({ reg: reg.id, attendeeId: attendee.id, typeId: t.id });
        continue;
      }
      if (reg && reg.status !== "CANCELLED") throw new OrderError("ALREADY", `${l.recipient.email} already has a ticket or request for this event.`, 409);
      plan.push({ reg: reg?.id ?? null, attendeeId: attendee.id, typeId: t.id });
    }

    // Claim the stock: all categories, or nothing
    for (const [typeId, count] of [...wanted.entries()].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const n = await tx.$executeRaw`
        UPDATE "TicketType" SET "reserved" = "reserved" + ${count}
        WHERE "id" = ${typeId} AND "eventId" = ${event.id} AND "sold" + "reserved" + ${count} <= "quantity"`;
      if (n !== 1) throw new OrderError("SOLD_OUT", `${byId.get(typeId)!.name} just sold out.`, 409);
    }

    const order = await tx.order.create({
      data: {
        eventId: event.id, organizationId: event.organizationId, buyerAttendeeId: buyerAttendee.id, buyerUserId: input.buyer.userId ?? null,
        subtotalMinor: subtotal, feeMinor: 0, totalMinor: subtotal, currency: event.currency,
        reservedAt: now, expiresAt: reservationExpiry(now),
      },
    });
    for (let i = 0; i < lines.length; i++) {
      const p = plan[i];
      const data = { ticketTypeId: p.typeId, status: "AWAITING_PAYMENT" as const, quantity: 1, orderId: order.id, inviteLinkId: null, decidedBy: null, decidedAt: null };
      const reg = p.reg
        ? await tx.registration.update({ where: { id: p.reg }, data: { ...data, ...(byId.get(p.typeId)!.requiresApproval ? { decidedBy: undefined, decidedAt: undefined } : {}) } })
        : await tx.registration.create({ data: { eventId: event.id, attendeeId: p.attendeeId, ...data } });
      await tx.orderItem.create({
        data: { orderId: order.id, eventId: event.id, ticketTypeId: p.typeId, registrationId: reg.id, unitPriceMinor: byId.get(p.typeId)!.priceMinor },
      });
    }
    await tx.inventoryLedger.createMany({
      data: [...wanted.entries()].map(([typeId, count]) => ({
        eventId: event.id, ticketTypeId: typeId, orderId: order.id, kind: "RESERVED" as const, deltaReserved: count,
      })),
    });

    // Nothing to pay: the reservation becomes a sale straight away
    if (subtotal === 0) issued.push(...(await completeInTx(tx, order.id)));
    return { order, paid: subtotal === 0 };
  }, TX).catch((e) => {
    // Two requests naming the same new person can collide on the one-registration-per-person rule
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      throw new OrderError("ALREADY", "One of those people already has a ticket or request for this event.", 409);
    }
    throw e;
  });

  await deliverTickets(event, issued, baseUrl);
  await settle(event.id);
  return {
    orderId: result.order.id,
    status: result.paid ? "PAID" : "RESERVED",
    totalMinor: result.order.totalMinor,
    currency: result.order.currency,
    expiresAt: result.order.expiresAt,
    tickets: issued.map((i) => ({ email: i.email, path: `/t/${i.token}` })),
  };
}

async function upsertAttendee(tx: Tx, organizationId: string, p: Recipient, consent: boolean) {
  const existing = await tx.attendee.findFirst({ where: { organizationId, email: p.email } });
  const clash = p.phone ? await tx.attendee.findFirst({ where: { organizationId, phone: p.phone } }) : null;
  const phone = clash && clash.id !== existing?.id ? null : p.phone;
  const consentData = consent && !existing?.marketingConsent ? { marketingConsent: true, consentAt: new Date(), consentSource: "checkout" } : {};
  return existing
    ? tx.attendee.update({ where: { id: existing.id }, data: { name: p.name, ...(phone && !existing.phone ? { phone } : {}), ...consentData } })
    : tx.attendee.create({ data: { organizationId, name: p.name, email: p.email, phone, ...consentData } });
}

// ---------- Completing (reservation -> sale -> tickets) ----------

// Runs inside a transaction that already holds the event lock. Safe to call twice: only the first call does anything.
async function completeInTx(tx: Tx, orderId: string): Promise<Issued[]> {
  const claimed = await tx.order.updateMany({
    where: { id: orderId, status: { in: ["RESERVED", "AWAITING_VERIFICATION"] } },
    data: { status: "PAID", completedAt: new Date() },
  });
  if (claimed.count !== 1) return [];

  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: { include: { registration: { include: { attendee: true } } } } } });
  const perType = new Map<string, number>();
  for (const it of order.items) perType.set(it.ticketTypeId, (perType.get(it.ticketTypeId) ?? 0) + 1);
  for (const [typeId, n] of perType) {
    const moved = await tx.$executeRaw`
      UPDATE "TicketType" SET "reserved" = "reserved" - ${n}, "sold" = "sold" + ${n}
      WHERE "id" = ${typeId} AND "reserved" >= ${n}`;
    if (moved !== 1) throw new Error("Inventory counters are out of step; the sale was rolled back.");
    await tx.inventoryLedger.create({ data: { eventId: order.eventId, ticketTypeId: typeId, orderId, kind: "SOLD", deltaReserved: -n, deltaSold: n } });
  }
  const out: Issued[] = [];
  for (const it of order.items) {
    await tx.registration.update({ where: { id: it.registrationId }, data: { status: "CONFIRMED", orderId } });
    await issueTicket(tx, { eventId: order.eventId, registrationId: it.registrationId, ticketTypeId: it.ticketTypeId, orderId });
    const token = await rotateRetrievalToken(tx, it.registrationId);
    out.push({ email: it.registration.attendee.email ?? "", name: it.registration.attendee.name, token });
  }
  return out;
}

async function deliverTickets(event: { name: string; startsAt: Date; timezone: string; venue: string }, issued: Issued[], baseUrl: string) {
  const when = (d: Date, tz: string) => dateTime(d, tz);
  await Promise.allSettled(
    issued.filter((i) => i.email).map((i) => sendMail(ticketIssuedMail(i.email, i.name, event.name, when(event.startsAt, event.timezone), event.venue, `${baseUrl}/t/${i.token}`))),
  );
}

// ---------- Releasing ----------

// Gives the held stock back. Only called when it is certain that no payment succeeded.
async function releaseInTx(tx: Tx, orderId: string): Promise<boolean> {
  const claimed = await tx.order.updateMany({
    where: { id: orderId, status: { in: ["RESERVED", "AWAITING_VERIFICATION"] } },
    data: { status: "EXPIRED", releasedAt: new Date() },
  });
  if (claimed.count !== 1) return false;
  const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: { include: { ticketType: true } } } });
  const perType = new Map<string, number>();
  for (const it of order.items) perType.set(it.ticketTypeId, (perType.get(it.ticketTypeId) ?? 0) + 1);
  for (const [typeId, n] of perType) {
    const back = await tx.$executeRaw`UPDATE "TicketType" SET "reserved" = "reserved" - ${n} WHERE "id" = ${typeId} AND "reserved" >= ${n}`;
    if (back !== 1) throw new Error("Inventory counters are out of step; the release was rolled back.");
    await tx.inventoryLedger.create({ data: { eventId: order.eventId, ticketTypeId: typeId, orderId, kind: "RELEASED", deltaReserved: -n } });
  }
  for (const it of order.items) {
    // An approved guest can try again; anyone else is free to register again later
    await tx.registration.update({
      where: { id: it.registrationId },
      data: it.ticketType.requiresApproval ? { status: "APPROVED", orderId: null } : { status: "CANCELLED" },
    });
  }
  return true;
}

// Called every few minutes. A reservation whose five minutes are up is released only if no payment was ever
// started; otherwise it waits, with its stock still protected, until the payment is verified.
export async function expireDueOrders(now = new Date(), limit = 100): Promise<{ released: number; awaitingVerification: number }> {
  const due = await db.order.findMany({ where: { status: "RESERVED", expiresAt: { lte: now } }, orderBy: { expiresAt: "asc" }, take: limit, select: { id: true, eventId: true } });
  let released = 0;
  let awaiting = 0;
  const events = new Set<string>();
  for (const d of due) {
    await db.$transaction(async (tx) => {
      await lockEvent(tx, d.eventId);
      const o = await tx.order.findUnique({ where: { id: d.id }, include: { _count: { select: { payments: true } } } });
      if (!o) return;
      const action = expiryAction({ status: o.status, expiresAt: o.expiresAt, paymentAttempts: o._count.payments }, now);
      if (action === "RELEASE") {
        if (await releaseInTx(tx, o.id)) released++;
      } else if (action === "AWAIT_VERIFICATION") {
        const moved = await tx.order.updateMany({ where: { id: o.id, status: "RESERVED" }, data: { status: "AWAITING_VERIFICATION" } });
        if (moved.count === 1) {
          await tx.inventoryLedger.create({ data: { eventId: o.eventId, orderId: o.id, kind: "EXPIRED", reason: "Time ran out with a payment attempt on record; stock stays protected until the payment is verified" } });
          awaiting++;
        }
      }
    }, TX);
    events.add(d.eventId);
  }
  for (const id of events) await settle(id);
  return { released, awaitingVerification: awaiting };
}

// ---------- Payment outcomes (Paystack verification calls these in Phase 3) ----------

export type PaymentOutcome = "COMPLETED" | "ALREADY_HANDLED" | "EXCEPTION";

// Trusted evidence says this order was paid. Tickets are issued exactly once; a repeat call changes nothing.
export async function applyVerifiedPayment(orderId: string, baseUrl: string): Promise<PaymentOutcome> {
  const order = await db.order.findUnique({ where: { id: orderId }, include: { event: true } });
  if (!order) throw new OrderError("NOT_FOUND", "Order not found.", 404);
  if (order.status === "PAID" || order.status === "EXCEPTION" || order.status === "REFUNDED") return "ALREADY_HANDLED";

  const issued: Issued[] = [];
  const outcome = await db.$transaction(async (tx): Promise<PaymentOutcome> => {
    await lockEvent(tx, order.eventId);
    const fresh = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { items: { include: { ticketType: true, registration: true } } } });
    if (fresh.status === "PAID" || fresh.status === "EXCEPTION" || fresh.status === "REFUNDED") return "ALREADY_HANDLED";

    if (fresh.status === "EXPIRED") {
      // The stock was released. Take it back only if it is still free and every guest's place is untouched.
      const stock = await tx.ticketType.findMany({ where: { eventId: fresh.eventId } });
      const wanted = new Map<string, number>();
      for (const it of fresh.items) wanted.set(it.ticketTypeId, (wanted.get(it.ticketTypeId) ?? 0) + 1);
      const placesIntact = fresh.items.every((it) =>
        it.ticketType.requiresApproval ? it.registration.status === "APPROVED" && !it.registration.orderId : it.registration.status === "CANCELLED");
      if (availabilityProblem(order.event.capacity, stock, wanted) || !placesIntact) {
        await tx.order.update({ where: { id: orderId }, data: { status: "EXCEPTION" } });
        await openFinding(tx, {
          eventId: fresh.eventId, orderId, code: "PAYMENT_WITHOUT_INVENTORY", severity: "CRITICAL",
          details: { reason: "A verified payment arrived after the reservation was released and the stock was no longer free." },
        });
        return "EXCEPTION";
      }
      for (const [typeId, n] of wanted) {
        const held = await tx.$executeRaw`
          UPDATE "TicketType" SET "reserved" = "reserved" + ${n}
          WHERE "id" = ${typeId} AND "sold" + "reserved" + ${n} <= "quantity"`;
        if (held !== 1) throw new Error("Stock check passed but the claim failed");
        await tx.inventoryLedger.create({ data: { eventId: fresh.eventId, ticketTypeId: typeId, orderId, kind: "RESERVED", deltaReserved: n, reason: "Taken back for a verified late payment" } });
      }
      for (const it of fresh.items) await tx.registration.update({ where: { id: it.registrationId }, data: { status: "AWAITING_PAYMENT", orderId } });
      await tx.order.update({ where: { id: orderId }, data: { status: "AWAITING_VERIFICATION", releasedAt: null } });
    }
    issued.push(...(await completeInTx(tx, orderId)));
    return "COMPLETED";
  }, TX);

  await deliverTickets(order.event, issued, baseUrl);
  await settle(order.eventId);
  return outcome;
}

// Trusted evidence says no payment succeeded for an order that was waiting for verification: release the stock.
export async function resolveWithoutPayment(orderId: string): Promise<boolean> {
  const order = await db.order.findUnique({ where: { id: orderId } });
  if (!order || order.status !== "AWAITING_VERIFICATION") return false;
  const done = await db.$transaction(async (tx) => {
    await lockEvent(tx, order.eventId);
    return releaseInTx(tx, orderId);
  }, TX);
  await settle(order.eventId);
  return done;
}

// ---------- helpers ----------

export async function openFinding(
  tx: Tx, f: { eventId: string; orderId?: string | null; code: string; severity: "MEDIUM" | "HIGH" | "CRITICAL"; details: Prisma.InputJsonValue },
) {
  const fingerprint = `${f.code}:${f.eventId}:${f.orderId ? `order:${f.orderId}` : "event"}`;
  const open = await tx.reconciliationFinding.findFirst({ where: { fingerprint, status: "OPEN" } });
  if (!open) await tx.reconciliationFinding.create({ data: { eventId: f.eventId, orderId: f.orderId ?? null, code: f.code, severity: f.severity, details: f.details, fingerprint } });
}

// Reconciliation runs straight after every relevant change. A failure here must never undo a sale.
async function settle(eventId: string) {
  try {
    await reconcileEvent(eventId);
  } catch (e) {
    console.error("Reconciliation failed for an event", eventId, e instanceof Error ? e.message : "");
  }
}

