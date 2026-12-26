import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  RESERVATION_MS, availabilityProblem, checkOrderLimits, duplicateRecipient, expiryAction, findDiscrepancies, reservationExpiry, sumLedger,
  type EventSnapshot,
} from "@/modules/orders/rules";

const r = (email: string, phone: string | null = null) => ({ name: "A B", email, phone });

describe("the reservation", () => {
  it("lasts exactly five minutes", () => {
    assert.equal(RESERVATION_MS, 300_000);
    const t = new Date("2027-01-01T10:00:00.000Z");
    assert.equal(reservationExpiry(t).toISOString(), "2027-01-01T10:05:00.000Z");
  });
});

describe("one ticket per person", () => {
  it("rejects the same email twice, in any capitals", () => {
    assert.equal(duplicateRecipient([r("a@x.com"), r("b@x.com")]), null);
    assert.equal(duplicateRecipient([r("a@x.com"), r("A@X.com")]), "A@X.com");
  });
  it("rejects the same phone number twice", () => {
    assert.equal(duplicateRecipient([r("a@x.com", "+2348031234567"), r("b@x.com", "+2348031234567")]), "+2348031234567");
  });
});

describe("organizer limits", () => {
  const perType = (count: number, max: number | null) => new Map([["t1", { name: "VIP", count, maxPerOrder: max }]]);
  it("does nothing when no limit is set", () => assert.equal(checkOrderLimits(perType(500, null), null), null));
  it("enforces a limit per category", () => {
    assert.equal(checkOrderLimits(perType(2, 2), null), null);
    assert.match(checkOrderLimits(perType(3, 2), null)!, /at most 2 VIP/);
  });
  it("enforces a limit for the whole order", () => {
    const two = new Map([["a", { name: "A", count: 2, maxPerOrder: null }], ["b", { name: "B", count: 2, maxPerOrder: null }]]);
    assert.equal(checkOrderLimits(two, 4), null);
    assert.match(checkOrderLimits(two, 3)!, /at most 3 tickets/);
  });
});

describe("availability", () => {
  const stock = [
    { id: "a", name: "General", quantity: 50, sold: 20, reserved: 10 },
    { id: "b", name: "VIP", quantity: 10, sold: 5, reserved: 5 },
  ];
  it("allows what is left", () => assert.equal(availabilityProblem(100, stock, new Map([["a", 20]])), null));
  it("refuses a category that is full, naming it", () => assert.match(availabilityProblem(100, stock, new Map([["b", 1]]))!, /VIP/));
  it("refuses more than the category has left", () => assert.ok(availabilityProblem(100, stock, new Map([["a", 21]]))));
  it("also respects the overall capacity", () => assert.match(availabilityProblem(45, stock, new Map([["a", 6]]))!, /places left/));
});

describe("when the five minutes are up", () => {
  const past = new Date("2027-01-01T10:00:00Z");
  const later = new Date("2027-01-01T10:06:00Z");
  it("does nothing before the time is up or for finished orders", () => {
    assert.equal(expiryAction({ status: "RESERVED", expiresAt: later, paymentAttempts: 0 }, past), "NONE");
    assert.equal(expiryAction({ status: "PAID", expiresAt: past, paymentAttempts: 0 }, later), "NONE");
  });
  it("releases when no payment was ever started", () => {
    assert.equal(expiryAction({ status: "RESERVED", expiresAt: past, paymentAttempts: 0 }, later), "RELEASE");
  });
  it("never releases on a guess when a payment attempt exists", () => {
    assert.equal(expiryAction({ status: "RESERVED", expiresAt: past, paymentAttempts: 1 }, later), "AWAIT_VERIFICATION");
  });
});

describe("reconciliation", () => {
  const clean = (): EventSnapshot => ({
    capacity: 100, ledgerCapacity: 100,
    types: [{ id: "t", name: "General", quantity: 100, sold: 10, reserved: 2, ledger: { capacity: 0, quantity: 100, reserved: 2, sold: 10 }, activeReservedItems: 2, liveTickets: 10 }],
    duplicateIssues: [], paidWithoutTickets: [], paymentWithoutValidOrder: [], staleReservations: [], stuckVerification: [],
  });
  const codes = (s: EventSnapshot) => findDiscrepancies(s).map((f) => f.code).sort();

  it("finds nothing when everything agrees", () => assert.deepEqual(codes(clean()), []));
  it("sums ledger entries", () => {
    assert.deepEqual(sumLedger([{ deltaCapacity: 0, deltaQuantity: 100, deltaReserved: 3, deltaSold: 0 }, { deltaCapacity: 0, deltaQuantity: 0, deltaReserved: -1, deltaSold: 1 }]),
      { capacity: 0, quantity: 100, reserved: 2, sold: 1 });
  });
  it("flags a counter that disagrees with the ledger", () => {
    const s = clean();
    s.types[0].sold = 11;
    s.types[0].liveTickets = 11;
    assert.ok(codes(s).includes("COUNTER_MISMATCH"));
  });
  it("flags reservations that do not match live orders, and sold that does not match tickets", () => {
    const s = clean();
    s.types[0].activeReservedItems = 1;
    s.types[0].liveTickets = 9;
    assert.deepEqual(codes(s), ["RESERVATION_MISMATCH", "SOLD_MISMATCH"]);
  });
  it("flags overselling as critical", () => {
    const s = clean();
    s.types[0].sold = 99;
    s.types[0].reserved = 5;
    const f = findDiscrepancies(s).find((x) => x.code === "OVERSELL")!;
    assert.equal(f.severity, "CRITICAL");
  });
  it("flags a capacity counter that disagrees with the ledger", () => {
    const s = clean();
    s.ledgerCapacity = 90;
    assert.ok(codes(s).includes("CAPACITY_MISMATCH"));
  });
  it("flags duplicate issuance, a payment without a valid order, and a paid order with the wrong tickets, all critical", () => {
    const s = clean();
    s.duplicateIssues = [{ registrationId: "r1", count: 2 }];
    s.paymentWithoutValidOrder = [{ orderId: "o1", status: "EXPIRED" }];
    s.paidWithoutTickets = [{ orderId: "o2", items: 2, tickets: 1 }];
    const f = findDiscrepancies(s);
    assert.deepEqual(f.map((x) => x.code).sort(), ["DUPLICATE_ISSUANCE", "PAID_ORDER_TICKET_MISMATCH", "PAYMENT_WITHOUT_VALID_ORDER"]);
    assert.ok(f.every((x) => x.severity === "CRITICAL"));
  });
  it("flags stale reservations and delayed verification as medium", () => {
    const s = clean();
    s.staleReservations = [{ orderId: "o1", expiresAt: new Date() }];
    s.stuckVerification = [{ orderId: "o2" }];
    assert.ok(findDiscrepancies(s).every((x) => x.severity === "MEDIUM"));
  });
});
