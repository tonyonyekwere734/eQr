import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import { db } from "@/lib/db";
import { outbox } from "@/lib/mail";
import {
  OrderError, applyVerifiedPayment, expireDueOrders, reserveOrder, resolveWithoutPayment, type ReserveInput,
} from "@/modules/orders/orders";
import { reconcileEvent } from "@/modules/orders/reconcile";
import { runMaintenance } from "@/modules/orders/maintenance";
import { RESERVATION_MS } from "@/modules/orders/rules";
import { makeEvent, makeOrg, resetDb } from "./helpers";

const BASE = "http://localhost:3000";
let n = 0;
let orgId: string;
const person = (name = "Guest") => ({ name: `${name} ${++n}`, email: `p${n}-${Math.random().toString(36).slice(2, 7)}@example.com`, phone: null as string | null });
const code = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e instanceof OrderError ? e.code : "other"; }
  return "none";
};

// A category on an event, with its opening ledger entry, the way createEvent would leave it
async function typeOf(eventId: string, name: string, o: { quantity?: number; priceMinor?: number; requiresApproval?: boolean; maxPerOrder?: number } = {}) {
  const cat = await db.ticketCategory.create({ data: { slug: `${name.toLowerCase()}-${++n}`, name } });
  const t = await db.ticketType.create({
    data: { eventId, categoryId: cat.id, name, quantity: o.quantity ?? 50, priceMinor: o.priceMinor ?? 0, requiresApproval: o.requiresApproval ?? false, maxPerOrder: o.maxPerOrder ?? null },
  });
  await db.inventoryLedger.create({ data: { eventId, ticketTypeId: t.id, kind: "CATEGORY_CREATED", deltaQuantity: t.quantity } });
  return t;
}
async function eventOf(o: { capacity?: number; maxTicketsPerOrder?: number } = {}) {
  const ev = await makeEvent(orgId, { capacity: o.capacity });
  if (o.maxTicketsPerOrder) await db.event.update({ where: { id: ev.id }, data: { maxTicketsPerOrder: o.maxTicketsPerOrder } });
  await db.inventoryLedger.create({ data: { eventId: ev.id, kind: "EVENT_CREATED", deltaCapacity: ev.capacity } });
  return ev;
}
const order = (eventId: string, lines: { typeId: string; who?: ReturnType<typeof person> }[], buyer = person("Buyer"), userId: string | null = null): ReserveInput => ({
  eventId, buyer: { ...buyer, userId }, lines: lines.map((l) => ({ ticketTypeId: l.typeId, recipient: l.who ?? person() })),
});
const counters = async (typeId: string) => db.ticketType.findUniqueOrThrow({ where: { id: typeId }, select: { sold: true, reserved: true } });
const user = () => db.user.create({ data: { email: `u${++n}@example.com`, passwordHash: "x", name: "Buyer" } });

beforeEach(async () => {
  await resetDb();
  outbox.length = 0;
  orgId = (await makeOrg()).id;
});

describe("free orders", () => {
  it("complete at once: several categories, one ticket per recipient, emailed to each", async () => {
    const ev = await eventOf();
    const gen = await typeOf(ev.id, "General");
    const vip = await typeOf(ev.id, "VIP");
    const a = person("A");
    const b = person("B");
    const r = await reserveOrder(order(ev.id, [{ typeId: gen.id, who: a }, { typeId: vip.id, who: b }]), BASE);
    assert.equal(r.status, "PAID");
    assert.equal(r.tickets.length, 2);
    assert.deepEqual(await counters(gen.id), { sold: 1, reserved: 0 });
    assert.deepEqual(await counters(vip.id), { sold: 1, reserved: 0 });
    const tickets = await db.ticket.findMany({ where: { orderId: r.orderId } });
    assert.equal(tickets.length, 2);
    assert.deepEqual(outbox.map((m) => m.to).sort(), [a.email, b.email].sort());
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: r.orderId } })).status, "PAID");
    assert.equal((await reconcileEvent(ev.id)).detected, 0);
  });

  it("the buyer can place another order for friends, but cannot hold a second ticket under their own email", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General");
    const me = person("Me");
    await reserveOrder(order(ev.id, [{ typeId: t.id, who: me }, { typeId: t.id }], me), BASE);
    await reserveOrder(order(ev.id, [{ typeId: t.id }, { typeId: t.id }], me), BASE);
    assert.equal(await db.ticket.count({ where: { eventId: ev.id } }), 4);
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: t.id, who: me }], me), BASE)), "ALREADY");
    assert.equal(await db.ticket.count({ where: { eventId: ev.id } }), 4);
  });

  it("the same person twice in one order is refused before anything is held", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General");
    const same = person();
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: t.id, who: same }, { typeId: t.id, who: { ...same, email: same.email.toUpperCase() } }]), BASE)), "DUPLICATE_RECIPIENT");
    assert.deepEqual(await counters(t.id), { sold: 0, reserved: 0 });
  });

  it("a phone number that already has a ticket cannot receive another", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General");
    await reserveOrder(order(ev.id, [{ typeId: t.id, who: { ...person(), phone: "08031234567" } }]), BASE);
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: t.id, who: { ...person(), phone: "+234 803 123 4567" } }]), BASE)), "ALREADY");
  });
});

describe("paid orders and the five-minute reservation", () => {
  it("need a signed-in account", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "VIP", { priceMinor: 500_000 });
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: t.id }]), BASE)), "ACCOUNT_REQUIRED");
  });

  it("hold the stock for exactly five minutes, all categories together", async () => {
    const ev = await eventOf();
    const gen = await typeOf(ev.id, "General", { priceMinor: 100_000 });
    const vip = await typeOf(ev.id, "VIP", { priceMinor: 500_000 });
    const u = await user();
    const r = await reserveOrder(order(ev.id, [{ typeId: gen.id }, { typeId: gen.id }, { typeId: vip.id }], person("Buyer"), u.id), BASE);
    assert.equal(r.status, "RESERVED");
    assert.equal(r.totalMinor, 700_000);
    const o = await db.order.findUniqueOrThrow({ where: { id: r.orderId } });
    assert.equal(o.expiresAt.getTime() - o.reservedAt.getTime(), RESERVATION_MS);
    assert.deepEqual(await counters(gen.id), { sold: 0, reserved: 2 });
    assert.deepEqual(await counters(vip.id), { sold: 0, reserved: 1 });
    assert.equal(await db.ticket.count(), 0); // nothing is issued before payment
    assert.equal(outbox.length, 0);
    assert.equal((await reconcileEvent(ev.id)).detected, 0);
  });

  it("are all-or-nothing: if one category is full, nothing is held", async () => {
    const ev = await eventOf();
    const gen = await typeOf(ev.id, "General", { priceMinor: 100_000 });
    const vip = await typeOf(ev.id, "VIP", { priceMinor: 500_000, quantity: 1 });
    const u = await user();
    await reserveOrder(order(ev.id, [{ typeId: vip.id }], person(), u.id), BASE);
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: gen.id }, { typeId: vip.id }], person(), u.id), BASE)), "SOLD_OUT");
    assert.deepEqual(await counters(gen.id), { sold: 0, reserved: 0 });
    assert.deepEqual(await counters(vip.id), { sold: 0, reserved: 1 });
  });

  it("never oversell when many people want the last tickets at once", async () => {
    const ev = await eventOf({ capacity: 3 });
    const t = await typeOf(ev.id, "General", { quantity: 3 });
    const results = await Promise.all(Array.from({ length: 8 }, () => code(reserveOrder(order(ev.id, [{ typeId: t.id }]), BASE))));
    assert.equal(results.filter((r) => r === "none").length, 3);
    assert.equal(results.filter((r) => r === "SOLD_OUT").length, 5);
    const c = await counters(t.id);
    assert.equal(c.sold + c.reserved, 3);
    assert.equal((await reconcileEvent(ev.id)).detected, 0);
  });

  it("respect the organizer's limits, and have no limit when none is set", async () => {
    const ev = await eventOf({ maxTicketsPerOrder: 3 });
    const gen = await typeOf(ev.id, "General", { maxPerOrder: 2 });
    const free = await typeOf(ev.id, "Free");
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: gen.id }, { typeId: gen.id }, { typeId: gen.id }]), BASE)), "ORDER_LIMIT");
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: free.id }, { typeId: free.id }, { typeId: free.id }, { typeId: free.id }]), BASE)), "ORDER_LIMIT");
    await reserveOrder(order(ev.id, [{ typeId: gen.id }, { typeId: gen.id }, { typeId: free.id }]), BASE);

    const open = await eventOf();
    const big = await typeOf(open.id, "General", { quantity: 40 });
    await reserveOrder(order(open.id, Array.from({ length: 30 }, () => ({ typeId: big.id }))), BASE);
    assert.equal((await counters(big.id)).sold, 30);
  });

  it("will not sell a paused or closed category", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General");
    await db.ticketType.update({ where: { id: t.id }, data: { salesState: "PAUSED" } });
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: t.id }]), BASE)), "CLOSED");
  });
});

describe("approval is per ticket category", () => {
  it("a category that needs approval cannot be bought until the person is approved", async () => {
    const ev = await eventOf();
    const direct = await typeOf(ev.id, "General");
    const gated = await typeOf(ev.id, "Backstage", { requiresApproval: true, priceMinor: 100_000 });
    const u = await user();
    const guest = person("Fan");
    await reserveOrder(order(ev.id, [{ typeId: direct.id }]), BASE); // no approval needed for the direct category
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: gated.id, who: guest }], person(), u.id), BASE)), "NEEDS_APPROVAL");

    const att = await db.attendee.findFirstOrThrow({ where: { email: guest.email } });
    await db.registration.create({ data: { eventId: ev.id, attendeeId: att.id, ticketTypeId: gated.id, status: "PENDING_APPROVAL", quantity: 1 } });
    assert.equal(await code(reserveOrder(order(ev.id, [{ typeId: gated.id, who: guest }], person(), u.id), BASE)), "NEEDS_APPROVAL");
    await db.registration.updateMany({ where: { attendeeId: att.id }, data: { status: "APPROVED" } });
    const r = await reserveOrder(order(ev.id, [{ typeId: gated.id, who: guest }], person(), u.id), BASE);
    assert.equal(r.status, "RESERVED");
  });

  it("when the reservation is released, an approved guest stays approved and can try again", async () => {
    const ev = await eventOf();
    const gated = await typeOf(ev.id, "Backstage", { requiresApproval: true, priceMinor: 100_000 });
    const u = await user();
    const guest = person("Fan");
    const att = await db.attendee.create({ data: { organizationId: orgId, name: guest.name, email: guest.email } });
    await db.registration.create({ data: { eventId: ev.id, attendeeId: att.id, ticketTypeId: gated.id, status: "APPROVED", quantity: 1 } });
    await reserveOrder(order(ev.id, [{ typeId: gated.id, who: guest }], person(), u.id), BASE);
    await expireDueOrders(new Date(Date.now() + RESERVATION_MS + 1000));
    assert.equal((await db.registration.findFirstOrThrow({ where: { attendeeId: att.id } })).status, "APPROVED");
    assert.equal((await reserveOrder(order(ev.id, [{ typeId: gated.id, who: guest }], person(), u.id), BASE)).status, "RESERVED");
  });
});

describe("expiry", () => {
  async function heldOrder(priceMinor = 100_000) {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General", { priceMinor });
    const u = await user();
    const r = await reserveOrder(order(ev.id, [{ typeId: t.id }, { typeId: t.id }], person(), u.id), BASE);
    return { ev, t, r };
  }
  const later = () => new Date(Date.now() + RESERVATION_MS + 1000);

  it("does nothing before the five minutes are up", async () => {
    const { t } = await heldOrder();
    assert.deepEqual(await expireDueOrders(new Date()), { released: 0, awaitingVerification: 0 });
    assert.deepEqual(await counters(t.id), { sold: 0, reserved: 2 });
  });

  it("releases an order that never started a payment, and lets the people register again", async () => {
    const { t, r, ev } = await heldOrder();
    assert.deepEqual(await expireDueOrders(later()), { released: 1, awaitingVerification: 0 });
    assert.deepEqual(await counters(t.id), { sold: 0, reserved: 0 });
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: r.orderId } })).status, "EXPIRED");
    assert.equal(await db.registration.count({ where: { eventId: ev.id, status: "CANCELLED" } }), 2);
    assert.equal((await reconcileEvent(ev.id)).detected, 0);
  });

  it("does not release an order that has a payment attempt: it waits for verification with its stock protected", async () => {
    const { t, r, ev } = await heldOrder();
    await db.payment.create({ data: { orderId: r.orderId, provider: "paystack", reference: `ref-${r.orderId}`, amountMinor: 200_000 } });
    assert.deepEqual(await expireDueOrders(later()), { released: 0, awaitingVerification: 1 });
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: r.orderId } })).status, "AWAITING_VERIFICATION");
    assert.deepEqual(await counters(t.id), { sold: 0, reserved: 2 });
    assert.equal((await reconcileEvent(ev.id)).detected, 0);
  });

  it("releases a waiting order once verification says no payment succeeded", async () => {
    const { t, r } = await heldOrder();
    await db.payment.create({ data: { orderId: r.orderId, provider: "paystack", reference: `ref-${r.orderId}`, amountMinor: 200_000 } });
    await expireDueOrders(later());
    assert.equal(await resolveWithoutPayment(r.orderId), true);
    assert.deepEqual(await counters(t.id), { sold: 0, reserved: 0 });
  });

  it("the maintenance job does the same", async () => {
    await heldOrder();
    const out = await runMaintenance(later());
    assert.equal(out.expiry.released, 1);
  });
});

describe("a verified payment", () => {
  it("turns the reservation into a sale and issues each ticket exactly once, however many times it is reported", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General", { priceMinor: 100_000 });
    const u = await user();
    const r = await reserveOrder(order(ev.id, [{ typeId: t.id }, { typeId: t.id }], person(), u.id), BASE);
    const calls = await Promise.all([applyVerifiedPayment(r.orderId, BASE), applyVerifiedPayment(r.orderId, BASE), applyVerifiedPayment(r.orderId, BASE)]);
    assert.equal(calls.filter((c) => c === "COMPLETED").length, 1);
    assert.equal(await db.ticket.count({ where: { orderId: r.orderId } }), 2);
    assert.deepEqual(await counters(t.id), { sold: 2, reserved: 0 });
    assert.equal(outbox.length, 2);
    assert.equal((await reconcileEvent(ev.id)).detected, 0);
  });

  it("late payment, stock still free: the order is completed", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General", { priceMinor: 100_000 });
    const u = await user();
    const r = await reserveOrder(order(ev.id, [{ typeId: t.id }], person(), u.id), BASE);
    await expireDueOrders(new Date(Date.now() + RESERVATION_MS + 1000)); // no payment attempt on record: released
    assert.equal(await applyVerifiedPayment(r.orderId, BASE), "COMPLETED");
    assert.deepEqual(await counters(t.id), { sold: 1, reserved: 0 });
    assert.equal(await db.ticket.count({ where: { orderId: r.orderId } }), 1);
  });

  it("late payment after the stock was reallocated: no oversell, no duplicate, kept for review", async () => {
    const ev = await eventOf({ capacity: 1 });
    const t = await typeOf(ev.id, "General", { quantity: 1, priceMinor: 100_000 });
    const u = await user();
    const first = await reserveOrder(order(ev.id, [{ typeId: t.id }], person(), u.id), BASE);
    await expireDueOrders(new Date(Date.now() + RESERVATION_MS + 1000));
    await reserveOrder(order(ev.id, [{ typeId: t.id }], person(), u.id), BASE); // someone else now holds the last ticket
    assert.equal(await applyVerifiedPayment(first.orderId, BASE), "EXCEPTION");
    assert.equal((await db.order.findUniqueOrThrow({ where: { id: first.orderId } })).status, "EXCEPTION");
    assert.equal(await db.ticket.count({ where: { orderId: first.orderId } }), 0);
    const c = await counters(t.id);
    assert.equal(c.sold + c.reserved, 1);
    const f = await db.reconciliationFinding.findFirstOrThrow({ where: { orderId: first.orderId } });
    assert.equal(f.code, "PAYMENT_WITHOUT_INVENTORY");
    assert.equal(f.severity, "CRITICAL");
    assert.equal(await applyVerifiedPayment(first.orderId, BASE), "ALREADY_HANDLED");
  });
});

describe("the inventory ledger and reconciliation", () => {
  it("records every step, and its sums match the counters", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General", { priceMinor: 100_000 });
    const u = await user();
    const r = await reserveOrder(order(ev.id, [{ typeId: t.id }], person(), u.id), BASE);
    await applyVerifiedPayment(r.orderId, BASE);
    const kinds = (await db.inventoryLedger.findMany({ where: { orderId: r.orderId }, orderBy: { createdAt: "asc" } })).map((l) => l.kind);
    assert.deepEqual(kinds, ["RESERVED", "SOLD", "ISSUED"]);
    const sums = await db.inventoryLedger.aggregate({ where: { ticketTypeId: t.id }, _sum: { deltaQuantity: true, deltaReserved: true, deltaSold: true } });
    assert.deepEqual([sums._sum.deltaQuantity, sums._sum.deltaReserved, sums._sum.deltaSold], [50, 0, 1]);
  });

  it("finds a tampered counter, keeps the finding, and marks it resolved when fixed", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General");
    await reserveOrder(order(ev.id, [{ typeId: t.id }]), BASE);
    await db.ticketType.update({ where: { id: t.id }, data: { sold: 5 } });
    const first = await reconcileEvent(ev.id);
    assert.ok(first.created >= 1);
    const codes = (await db.reconciliationFinding.findMany({ where: { eventId: ev.id, status: "OPEN" } })).map((f) => f.code);
    assert.ok(codes.includes("COUNTER_MISMATCH") && codes.includes("SOLD_MISMATCH"));
    assert.equal((await reconcileEvent(ev.id)).created, 0); // the same problem is not reported twice
    await db.ticketType.update({ where: { id: t.id }, data: { sold: 1 } });
    await reconcileEvent(ev.id);
    assert.equal(await db.reconciliationFinding.count({ where: { eventId: ev.id, status: "OPEN" } }), 0);
    assert.ok(await db.reconciliationFinding.count({ where: { eventId: ev.id, status: "RESOLVED" } }));
  });

  it("finds duplicate issuance", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General");
    const r = await reserveOrder(order(ev.id, [{ typeId: t.id }]), BASE);
    const tk = await db.ticket.findFirstOrThrow({ where: { orderId: r.orderId } });
    await db.ticket.create({ data: { eventId: ev.id, registrationId: tk.registrationId, ticketTypeId: t.id, admissionHash: "dup-hash", displayCode: "TKT-DUPL-ICAT", orderId: r.orderId } });
    await reconcileEvent(ev.id);
    const f = await db.reconciliationFinding.findFirst({ where: { eventId: ev.id, code: "DUPLICATE_ISSUANCE" } });
    assert.equal(f?.severity, "CRITICAL");
  });

  it("(needs prisma/manual/phase2_inventory.sql) the ledger cannot be edited or deleted", async () => {
    const ev = await eventOf();
    const row = await db.inventoryLedger.findFirstOrThrow({ where: { eventId: ev.id } });
    await assert.rejects(db.inventoryLedger.update({ where: { id: row.id }, data: { reason: "edited" } }));
    await assert.rejects(db.inventoryLedger.delete({ where: { id: row.id } }));
  });

  it("(needs prisma/manual/phase2_inventory.sql) a reservation cannot be extended", async () => {
    const ev = await eventOf();
    const t = await typeOf(ev.id, "General", { priceMinor: 100_000 });
    const u = await user();
    const r = await reserveOrder(order(ev.id, [{ typeId: t.id }], person(), u.id), BASE);
    await assert.rejects(db.order.update({ where: { id: r.orderId }, data: { expiresAt: new Date(Date.now() + 3_600_000) } }));
  });
});
