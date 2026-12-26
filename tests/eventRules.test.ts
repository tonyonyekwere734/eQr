import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  diffEvent, publishBlockers, validateCapacity, validateNewTicketType, validateTicketTypeEdit, type EventFields, type TicketTypeNow,
} from "@/modules/events/rules";

const base: EventFields = {
  name: "Youth Camp", description: null, city: "Lagos", venue: "Hope Gardens", startsAt: new Date("2027-01-15T18:00:00Z"),
  doorsAt: null, timezone: "Africa/Lagos", capacity: 100, coverImageUrl: null,
};

describe("ready to publish", () => {
  it("needs a name, a date, a place and one ticket category", () => {
    assert.deepEqual(publishBlockers({ name: "Youth Camp", startsAt: base.startsAt, venue: "Hall", city: "Lagos" }, 1), []);
    assert.equal(publishBlockers({ name: " ", startsAt: base.startsAt, venue: "Hall", city: "Lagos" }, 1).length, 1);
    assert.equal(publishBlockers({ name: "A", startsAt: null, venue: "Hall", city: "Lagos" }, 1).length, 1);
    assert.equal(publishBlockers({ name: "A", startsAt: base.startsAt, venue: "", city: "Lagos" }, 1).length, 1);
    assert.equal(publishBlockers({ name: "A", startsAt: base.startsAt, venue: "Hall", city: "Lagos" }, 0).length, 1);
    assert.equal(publishBlockers({ name: "", startsAt: null, venue: "", city: "" }, 0).length, 4);
  });
});

describe("change history", () => {
  it("lists only what changed, with old and new values", () => {
    const d = diffEvent(base, { ...base, venue: "Eko Hall", capacity: 150 });
    assert.deepEqual(d.map((c) => c.field).sort(), ["capacity", "venue"]);
    const v = d.find((c) => c.field === "venue")!;
    assert.equal(v.oldValue, "Hope Gardens");
    assert.equal(v.newValue, "Eko Hall");
  });
  it("sees no change when a date is set to the same moment", () => {
    assert.deepEqual(diffEvent(base, { ...base, startsAt: new Date("2027-01-15T18:00:00Z") }), []);
  });
  it("records a moved start time as ISO text", () => {
    const d = diffEvent(base, { ...base, startsAt: new Date("2027-01-16T18:00:00Z") });
    assert.equal(d[0].newValue, "2027-01-16T18:00:00.000Z");
  });
});

describe("capacity", () => {
  it("can go up, and down only as far as tickets issued and categories allow", () => {
    assert.equal(validateCapacity(150, { issued: 40, allocated: 100 }), null);
    assert.equal(validateCapacity(100, { issued: 40, allocated: 100 }), null);
    assert.match(validateCapacity(30, { issued: 40, allocated: 20 })!, /issued/);
    assert.match(validateCapacity(80, { issued: 10, allocated: 100 })!, /categories/);
    assert.ok(validateCapacity(0, { issued: 0, allocated: 0 }));
    assert.ok(validateCapacity(1.5, { issued: 0, allocated: 0 }));
  });
});

describe("new ticket categories", () => {
  it("must fit in the remaining capacity", () => {
    assert.equal(validateNewTicketType({ priceMinor: 0, quantity: 20 }, { capacity: 100, allocated: 80 }), null);
    assert.match(validateNewTicketType({ priceMinor: 0, quantity: 21 }, { capacity: 100, allocated: 80 })!, /20 places/);
    assert.ok(validateNewTicketType({ priceMinor: -1, quantity: 1 }, { capacity: 100, allocated: 0 }));
  });
});

describe("existing ticket categories", () => {
  const tt: TicketTypeNow = { priceMinor: 500000, quantity: 50, sold: 10, reserved: 2, salesState: "OPEN" };
  const room = { capacity: 100, allocated: 80 };

  it("before publication, price and quantity are free to change", () => {
    assert.equal(validateTicketTypeEdit(false, tt, { priceMinor: 700000 }, room), null);
    assert.equal(validateTicketTypeEdit(false, tt, { quantity: 20 }, room), null);
  });
  it("before publication, quantity still cannot drop below what is sold or held", () => {
    assert.match(validateTicketTypeEdit(false, tt, { quantity: 11 }, room)!, /12 tickets/);
  });
  it("after publication the price is locked", () => {
    assert.match(validateTicketTypeEdit(true, tt, { priceMinor: 600000 }, room)!, /prices cannot change/);
    assert.equal(validateTicketTypeEdit(true, tt, { priceMinor: 500000 }, room), null); // unchanged is fine
  });
  it("after publication quantity can only go up, within the remaining capacity", () => {
    assert.match(validateTicketTypeEdit(true, tt, { quantity: 40 }, room)!, /cannot be lowered/);
    assert.equal(validateTicketTypeEdit(true, tt, { quantity: 70 }, room), null); // 80 - 50 + 70 = 100
    assert.match(validateTicketTypeEdit(true, tt, { quantity: 71 }, room)!, /left in the event's capacity/);
  });
  it("sales can be paused and reopened, and closing is permanent", () => {
    assert.equal(validateTicketTypeEdit(true, tt, { salesState: "PAUSED" }, room), null);
    assert.equal(validateTicketTypeEdit(true, { ...tt, salesState: "PAUSED" }, { salesState: "OPEN" }, room), null);
    assert.equal(validateTicketTypeEdit(true, { ...tt, salesState: "PAUSED" }, { salesState: "CLOSED" }, room), null);
    assert.match(validateTicketTypeEdit(true, { ...tt, salesState: "CLOSED" }, { salesState: "OPEN" }, room)!, /closed for good/);
  });
});
