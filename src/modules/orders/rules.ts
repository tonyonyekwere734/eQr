// The approved rules for orders, reservations and inventory, as pure functions that can be tested without a database.

// A reservation lasts exactly five minutes from the moment the backend creates it. It is never extended.
export const RESERVATION_MS = 5 * 60 * 1000;
export const reservationExpiry = (reservedAt: Date) => new Date(reservedAt.getTime() + RESERVATION_MS);

// Protects the server from absurd requests. This is input validation, not a business limit on organizers or buyers.
export const MAX_LINES_PER_REQUEST = 100;

export type Recipient = { name: string; email: string; phone: string | null };

// Every ticket goes to a different person: one email address or contact can receive only one ticket per event.
export function duplicateRecipient(recipients: readonly Recipient[]): string | null {
  const emails = new Set<string>();
  const phones = new Set<string>();
  for (const r of recipients) {
    const e = r.email.toLowerCase();
    if (emails.has(e)) return r.email;
    emails.add(e);
    if (r.phone) {
      if (phones.has(r.phone)) return r.phone;
      phones.add(r.phone);
    }
  }
  return null;
}

// Organizer-set limits. When a limit is not set there is no organizer-defined limit.
export function checkOrderLimits(
  perType: ReadonlyMap<string, { name: string; count: number; maxPerOrder: number | null }>,
  eventMaxPerOrder: number | null,
): string | null {
  let total = 0;
  for (const t of perType.values()) {
    total += t.count;
    if (t.maxPerOrder !== null && t.count > t.maxPerOrder) {
      return `You can buy at most ${t.maxPerOrder} ${t.name} ticket${t.maxPerOrder === 1 ? "" : "s"} in one order.`;
    }
  }
  if (eventMaxPerOrder !== null && total > eventMaxPerOrder) {
    return `You can buy at most ${eventMaxPerOrder} ticket${eventMaxPerOrder === 1 ? "" : "s"} in one order.`;
  }
  return null;
}

export type StockRow = { id: string; name: string; quantity: number; sold: number; reserved: number };

// Overall capacity = configured capacity - active reservations - sold. Category capacity likewise.
export function availabilityProblem(capacity: number, stock: readonly StockRow[], wanted: ReadonlyMap<string, number>): string | null {
  const taken = stock.reduce((n, t) => n + t.sold + t.reserved, 0);
  const total = [...wanted.values()].reduce((n, c) => n + c, 0);
  for (const t of stock) {
    const n = wanted.get(t.id);
    if (n && t.quantity - t.sold - t.reserved < n) return `${t.name} is sold out or does not have ${n} left.`;
  }
  if (capacity - taken < total) return "The event does not have that many places left.";
  return null;
}

// What happens when a reservation's five minutes are up.
// An order with any payment attempt is never released on a guess: it waits for verification.
export type ExpiryAction = "NONE" | "RELEASE" | "AWAIT_VERIFICATION";
export function expiryAction(o: { status: string; expiresAt: Date; paymentAttempts: number }, now: Date): ExpiryAction {
  if (o.status !== "RESERVED" || o.expiresAt > now) return "NONE";
  return o.paymentAttempts === 0 ? "RELEASE" : "AWAIT_VERIFICATION";
}

// ---------- Reconciliation ----------

export type Sums = { capacity: number; quantity: number; reserved: number; sold: number };
export const sumLedger = (rows: readonly { deltaCapacity: number; deltaQuantity: number; deltaReserved: number; deltaSold: number }[]): Sums =>
  rows.reduce(
    (a, r) => ({ capacity: a.capacity + r.deltaCapacity, quantity: a.quantity + r.deltaQuantity, reserved: a.reserved + r.deltaReserved, sold: a.sold + r.deltaSold }),
    { capacity: 0, quantity: 0, reserved: 0, sold: 0 },
  );

export type Finding = { code: string; severity: "MEDIUM" | "HIGH" | "CRITICAL"; orderId?: string | null; key: string; details: Record<string, unknown> };

export type EventSnapshot = {
  capacity: number;
  ledgerCapacity: number;
  types: { id: string; name: string; quantity: number; sold: number; reserved: number; ledger: Sums; activeReservedItems: number; liveTickets: number }[];
  duplicateIssues: { registrationId: string; count: number }[];
  paidWithoutTickets: { orderId: string; items: number; tickets: number }[];
  paymentWithoutValidOrder: { orderId: string; status: string }[];
  staleReservations: { orderId: string; expiresAt: Date }[];
  stuckVerification: { orderId: string }[];
};

// Compares the counters with the ledger, the live orders and the issued tickets, and reports every disagreement.
export function findDiscrepancies(s: EventSnapshot): Finding[] {
  const out: Finding[] = [];
  const add = (f: Finding) => out.push(f);

  if (s.ledgerCapacity !== s.capacity) {
    add({ code: "CAPACITY_MISMATCH", severity: "HIGH", key: "event", details: { counter: s.capacity, ledger: s.ledgerCapacity } });
  }
  let taken = 0;
  let quantities = 0;
  for (const t of s.types) {
    taken += t.sold + t.reserved;
    quantities += t.quantity;
    if (t.sold + t.reserved > t.quantity) {
      add({ code: "OVERSELL", severity: "CRITICAL", key: `type:${t.id}`, details: { category: t.name, quantity: t.quantity, sold: t.sold, reserved: t.reserved } });
    }
    if (t.ledger.quantity !== t.quantity || t.ledger.reserved !== t.reserved || t.ledger.sold !== t.sold) {
      add({
        code: "COUNTER_MISMATCH", severity: "HIGH", key: `type:${t.id}`,
        details: { category: t.name, counters: { quantity: t.quantity, reserved: t.reserved, sold: t.sold }, ledger: t.ledger },
      });
    }
    if (t.reserved !== t.activeReservedItems) {
      add({ code: "RESERVATION_MISMATCH", severity: "HIGH", key: `type:${t.id}`, details: { category: t.name, counter: t.reserved, activeOrderItems: t.activeReservedItems } });
    }
    if (t.sold !== t.liveTickets) {
      add({ code: "SOLD_MISMATCH", severity: "HIGH", key: `type:${t.id}`, details: { category: t.name, counter: t.sold, issuedTickets: t.liveTickets } });
    }
  }
  if (taken > s.capacity) add({ code: "OVERSELL", severity: "CRITICAL", key: "event", details: { capacity: s.capacity, soldAndReserved: taken } });
  if (quantities > s.capacity) add({ code: "ALLOCATION_EXCEEDS_CAPACITY", severity: "HIGH", key: "event", details: { capacity: s.capacity, categories: quantities } });

  for (const d of s.duplicateIssues) add({ code: "DUPLICATE_ISSUANCE", severity: "CRITICAL", key: `reg:${d.registrationId}`, details: d });
  for (const o of s.paidWithoutTickets) add({ code: "PAID_ORDER_TICKET_MISMATCH", severity: "CRITICAL", orderId: o.orderId, key: `order:${o.orderId}`, details: o });
  for (const o of s.paymentWithoutValidOrder) add({ code: "PAYMENT_WITHOUT_VALID_ORDER", severity: "CRITICAL", orderId: o.orderId, key: `order:${o.orderId}`, details: o });
  for (const o of s.staleReservations) add({ code: "STALE_RESERVATION", severity: "MEDIUM", orderId: o.orderId, key: `order:${o.orderId}`, details: { expiresAt: o.expiresAt.toISOString() } });
  for (const o of s.stuckVerification) add({ code: "VERIFICATION_DELAYED", severity: "MEDIUM", orderId: o.orderId, key: `order:${o.orderId}`, details: {} });
  return out;
}
