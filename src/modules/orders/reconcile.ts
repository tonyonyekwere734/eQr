import type { Prisma } from "../../generated/prisma/client";
import { db } from "@/lib/db";
import { findDiscrepancies, sumLedger, type EventSnapshot, type Sums } from "@/modules/orders/rules";

const none: Sums = { capacity: 0, quantity: 0, reserved: 0, sold: 0 };

// Compares an event's counters with its immutable ledger, its live orders and its issued tickets.
// Every disagreement becomes a finding that stays on record. Nothing here changes inventory: anything that
// is ambiguous or has financial consequences is left for controlled review.
export async function reconcileEvent(eventId: string, now = new Date()) {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { capacity: true } });
  const missingEvent = !event;

  const [types, ledger, activeItems, liveTickets, dupes, paidOrders, successPayments, stale, stuck] = await Promise.all([
    db.ticketType.findMany({ where: { eventId } }),
    db.inventoryLedger.groupBy({ by: ["ticketTypeId"], where: { eventId }, _sum: { deltaCapacity: true, deltaQuantity: true, deltaReserved: true, deltaSold: true } }),
    db.orderItem.groupBy({ by: ["ticketTypeId"], where: { eventId, order: { status: { in: ["RESERVED", "AWAITING_VERIFICATION"] } } }, _count: { _all: true } }),
    db.ticket.groupBy({ by: ["ticketTypeId"], where: { eventId, status: { not: "VOID" } }, _count: { _all: true } }),
    db.ticket.groupBy({ by: ["registrationId"], where: { eventId, status: { not: "VOID" } }, _count: { _all: true }, having: { registrationId: { _count: { gt: 1 } } } }),
    db.order.findMany({ where: { eventId, status: "PAID" }, select: { id: true, _count: { select: { items: true, tickets: true } } } }),
    db.payment.findMany({ where: { status: "SUCCESS", order: { eventId, status: { in: ["RESERVED", "AWAITING_VERIFICATION", "EXPIRED"] } } }, select: { orderId: true, order: { select: { status: true } } } }),
    db.order.findMany({ where: { eventId, status: "RESERVED", expiresAt: { lt: new Date(now.getTime() - 2 * 60_000) } }, select: { id: true, expiresAt: true } }),
    db.order.findMany({ where: { eventId, status: "AWAITING_VERIFICATION", expiresAt: { lt: new Date(now.getTime() - 30 * 60_000) } }, select: { id: true } }),
  ]);

  const toSums = (g: { _sum: { deltaCapacity: number | null; deltaQuantity: number | null; deltaReserved: number | null; deltaSold: number | null } }): Sums =>
    sumLedger([{ deltaCapacity: g._sum.deltaCapacity ?? 0, deltaQuantity: g._sum.deltaQuantity ?? 0, deltaReserved: g._sum.deltaReserved ?? 0, deltaSold: g._sum.deltaSold ?? 0 }]);
  const ledgerOf = new Map(ledger.map((g) => [g.ticketTypeId, toSums(g)] as [string | null, Sums]));
  const items = new Map(activeItems.map((g) => [g.ticketTypeId, g._count._all] as [string, number]));
  const live = new Map(liveTickets.map((g) => [g.ticketTypeId, g._count._all] as [string, number]));

  const snapshot: EventSnapshot = {
    capacity: event?.capacity ?? 0,
    ledgerCapacity: (ledgerOf.get(null) ?? none).capacity,
    types: types.map((t) => ({
      id: t.id, name: t.name, quantity: t.quantity, sold: t.sold, reserved: t.reserved,
      ledger: ledgerOf.get(t.id) ?? none, activeReservedItems: items.get(t.id) ?? 0, liveTickets: live.get(t.id) ?? 0,
    })),
    duplicateIssues: dupes.map((d) => ({ registrationId: d.registrationId, count: d._count._all })),
    paidWithoutTickets: paidOrders.filter((o) => o._count.items !== o._count.tickets).map((o) => ({ orderId: o.id, items: o._count.items, tickets: o._count.tickets })),
    paymentWithoutValidOrder: successPayments.map((p) => ({ orderId: p.orderId, status: p.order.status })),
    staleReservations: stale.map((o) => ({ orderId: o.id, expiresAt: o.expiresAt })),
    stuckVerification: stuck.map((o) => ({ orderId: o.id })),
  };
  // A deleted draft keeps its ledger but has nothing left to compare
  const found = missingEvent ? [] : findDiscrepancies(snapshot);

  return db.$transaction(async (tx) => {
    const open = await tx.reconciliationFinding.findMany({ where: { eventId, status: "OPEN" } });
    const openByPrint = new Map(open.map((f) => [f.fingerprint, f] as [string, (typeof open)[number]]));
    const seen = new Set<string>();
    let created = 0;
    for (const f of found) {
      const fingerprint = `${f.code}:${eventId}:${f.key}`;
      seen.add(fingerprint);
      if (openByPrint.has(fingerprint)) continue;
      await tx.reconciliationFinding.create({
        data: { eventId, orderId: f.orderId ?? null, code: f.code, severity: f.severity, details: f.details as Prisma.InputJsonValue, fingerprint },
      });
      created++;
    }
    // A finding whose problem has gone away is marked resolved, never deleted
    let resolved = 0;
    for (const f of open) {
      if (!seen.has(f.fingerprint) && !f.code.startsWith("PAYMENT_WITHOUT_INVENTORY")) {
        await tx.reconciliationFinding.update({ where: { id: f.id }, data: { status: "RESOLVED", resolvedAt: new Date() } });
        resolved++;
      }
    }
    return { detected: found.length, created, resolved };
  });
}

// Every five minutes (and on demand): release or park expired reservations, then reconcile every live event.
export async function reconcileAll(now = new Date()) {
  const events = await db.event.findMany({
    where: { OR: [{ status: "PUBLISHED" }, { orders: { some: { status: { in: ["RESERVED", "AWAITING_VERIFICATION"] } } } }] },
    select: { id: true },
    take: 1000,
  });
  let findings = 0;
  for (const e of events) findings += (await reconcileEvent(e.id, now)).created;
  return { events: events.length, newFindings: findings };
}

