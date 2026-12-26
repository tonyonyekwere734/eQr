import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import { db } from "@/lib/db";
import { outbox } from "@/lib/mail";
import { registerForEvent } from "@/modules/registrations/register";
import {
  EventError, addTicketType, deleteDraft, publishEvent, updateEvent, updateTicketType, type EventCtx,
} from "@/modules/events/eventEdit";
import { guest, issueTicketFor, makeEvent, makeMember, makeOrg, makeTicketType, resetDb } from "./helpers";

const BASE = "http://localhost:3000";
let ctx: EventCtx;
let orgId: string;
let n = 0;
const code = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e instanceof EventError ? e.code : "other"; }
  return "none";
};
const cat = (name: string) => db.ticketCategory.create({ data: { slug: `${name.toLowerCase()}-${++n}`, name } });

beforeEach(async () => {
  await resetDb();
  outbox.length = 0;
  const org = await makeOrg();
  orgId = org.id;
  const m = await makeMember(org.id);
  ctx = { organizationId: org.id, userId: m.user.id };
});

describe("publishing", () => {
  it("is blocked until the event has a ticket category", async () => {
    const ev = await makeEvent(orgId, { status: "DRAFT" });
    assert.equal(await code(publishEvent(ctx, ev.id)), "NOT_READY");
    await makeTicketType(ev.id);
    await publishEvent(ctx, ev.id);
    const row = await db.event.findUniqueOrThrow({ where: { id: ev.id } });
    assert.equal(row.status, "PUBLISHED");
    assert.ok(row.publishedAt);
    assert.equal(await code(publishEvent(ctx, ev.id)), "ALREADY_PUBLISHED");
  });
  it("only works on the organizer's own events", async () => {
    const other = await makeOrg("Other");
    const ev = await makeEvent(other.id, { status: "DRAFT" });
    await makeTicketType(ev.id);
    assert.equal(await code(publishEvent(ctx, ev.id)), "NOT_FOUND");
  });
});

describe("editing a draft", () => {
  it("changes anything, with no history and no emails", async () => {
    const ev = await makeEvent(orgId, { status: "DRAFT" });
    await updateEvent(ctx, ev.id, { venue: "Eko Hall", capacity: 200 }, BASE);
    assert.equal((await db.event.findUniqueOrThrow({ where: { id: ev.id } })).venue, "Eko Hall");
    assert.equal(await db.eventChange.count(), 0);
    assert.equal(outbox.length, 0);
  });
});

describe("editing a published event", () => {
  it("records old and new values with who made the change, and emails every registered attendee once", async () => {
    const ev = await makeEvent(orgId);
    const tt = await makeTicketType(ev.id);
    await issueTicketFor(ev.id, tt.id);
    await issueTicketFor(ev.id, tt.id);
    const r = await updateEvent(ctx, ev.id, { venue: "Eko Hall", description: "New details" }, BASE);
    assert.equal(r.changed, 2);
    const rows = await db.eventChange.findMany({ where: { eventId: ev.id }, orderBy: { field: "asc" } });
    assert.deepEqual(rows.map((c) => c.field), ["description", "venue"]);
    const venue = rows.find((c) => c.field === "venue")!;
    assert.equal(venue.oldValue, "Test Hall");
    assert.equal(venue.newValue, "Eko Hall");
    assert.equal(venue.actorId, ctx.userId);
    assert.equal(outbox.length, 2);
    assert.match(outbox[0].text, /Venue: Test Hall → Eko Hall/);
  });
  it("does nothing, and sends nothing, when nothing changed", async () => {
    const ev = await makeEvent(orgId);
    assert.equal((await updateEvent(ctx, ev.id, { venue: "Test Hall" }, BASE)).changed, 0);
    assert.equal(await db.eventChange.count(), 0);
  });
  it("capacity can rise, but not below issued tickets or the categories' total", async () => {
    const ev = await makeEvent(orgId, { capacity: 100 });
    const tt = await makeTicketType(ev.id, { quantity: 60 });
    await issueTicketFor(ev.id, tt.id);
    assert.equal(await code(updateEvent(ctx, ev.id, { capacity: 50 }, BASE)), "CAPACITY");
    await updateEvent(ctx, ev.id, { capacity: 60 }, BASE);
    await updateEvent(ctx, ev.id, { capacity: 500 }, BASE);
    assert.equal((await db.event.findUniqueOrThrow({ where: { id: ev.id } })).capacity, 500);
  });
});

describe("ticket categories", () => {
  it("a new category can be added after publication, but not twice, and only within capacity", async () => {
    const ev = await makeEvent(orgId, { capacity: 100 });
    await makeTicketType(ev.id, { quantity: 50 });
    const vip = await cat("VIP");
    await addTicketType(ctx, ev.id, { categoryId: vip.id, priceMinor: 1_000_000, quantity: 30 }, BASE);
    assert.equal(await code(addTicketType(ctx, ev.id, { categoryId: vip.id, priceMinor: 0, quantity: 1 }, BASE)), "DUPLICATE");
    const early = await cat("Early");
    assert.equal(await code(addTicketType(ctx, ev.id, { categoryId: early.id, priceMinor: 0, quantity: 21 }, BASE)), "INVALID");
    assert.equal(await db.eventChange.count({ where: { eventId: ev.id } }), 1);
  });

  it("price and quantity are open on a draft but locked after publication (quantity can still rise)", async () => {
    const draft = await makeEvent(orgId, { status: "DRAFT", capacity: 100 });
    const a = await makeTicketType(draft.id, { quantity: 50, priceMinor: 100 });
    await updateTicketType(ctx, draft.id, a.id, { priceMinor: 200, quantity: 20 }, BASE);
    const row = await db.ticketType.findUniqueOrThrow({ where: { id: a.id } });
    assert.equal(row.priceMinor, 200);
    assert.equal(row.quantity, 20);

    const live = await makeEvent(orgId, { capacity: 100 });
    const b = await makeTicketType(live.id, { quantity: 50, priceMinor: 100 });
    assert.equal(await code(updateTicketType(ctx, live.id, b.id, { priceMinor: 300 }, BASE)), "LOCKED");
    assert.equal(await code(updateTicketType(ctx, live.id, b.id, { quantity: 40 }, BASE)), "LOCKED");
    await updateTicketType(ctx, live.id, b.id, { quantity: 80 }, BASE);
    assert.equal((await db.ticketType.findUniqueOrThrow({ where: { id: b.id } })).quantity, 80);
    assert.equal(await code(updateTicketType(ctx, live.id, b.id, { quantity: 101 }, BASE)), "LOCKED");
  });

  it("two edits that together would exceed capacity: only one wins", async () => {
    const ev = await makeEvent(orgId, { capacity: 100 });
    const a = await makeTicketType(ev.id, { quantity: 50 });
    const bCat = await cat("B");
    const b = await db.ticketType.create({ data: { eventId: ev.id, categoryId: bCat.id, name: "B", quantity: 40 } });
    const results = await Promise.all([
      code(updateTicketType(ctx, ev.id, a.id, { quantity: 60 }, BASE)),
      code(updateTicketType(ctx, ev.id, b.id, { quantity: 50 }, BASE)),
    ]);
    assert.equal(results.filter((r) => r === "none").length, 1);
    const sum = await db.ticketType.aggregate({ where: { eventId: ev.id }, _sum: { quantity: true } });
    assert.ok((sum._sum.quantity ?? 0) <= 100);
  });

  it("paused sales refuse new registrations; reopening works; closed is forever; issued tickets stay valid", async () => {
    const ev = await makeEvent(orgId);
    const tt = await makeTicketType(ev.id);
    const t = await issueTicketFor(ev.id, tt.id);
    await updateTicketType(ctx, ev.id, tt.id, { salesState: "PAUSED" }, BASE);
    const refused = await registerForEvent({ eventId: ev.id, ticketTypeId: tt.id, ...guest() });
    assert.equal(refused.ok, false);
    await updateTicketType(ctx, ev.id, tt.id, { salesState: "OPEN" }, BASE);
    assert.equal((await registerForEvent({ eventId: ev.id, ticketTypeId: tt.id, ...guest() })).ok, true);
    await updateTicketType(ctx, ev.id, tt.id, { salesState: "CLOSED" }, BASE);
    assert.equal(await code(updateTicketType(ctx, ev.id, tt.id, { salesState: "OPEN" }, BASE)), "LOCKED");
    assert.ok(t);
    assert.equal((await db.ticket.findFirstOrThrow({ where: { eventId: ev.id } })).status, "VALID");
  });
});

describe("deleting", () => {
  it("a never-published draft can be deleted", async () => {
    const ev = await makeEvent(orgId, { status: "DRAFT" });
    await makeTicketType(ev.id);
    await deleteDraft(ctx, ev.id);
    assert.equal(await db.event.count({ where: { id: ev.id } }), 0);
  });
  it("a published event can never be deleted", async () => {
    const ev = await makeEvent(orgId);
    assert.equal(await code(deleteDraft(ctx, ev.id)), "PUBLISHED");
  });
  it("a draft that has guests cannot be deleted", async () => {
    const ev = await makeEvent(orgId);
    const tt = await makeTicketType(ev.id);
    await issueTicketFor(ev.id, tt.id);
    await db.event.update({ where: { id: ev.id }, data: { status: "DRAFT" } });
    assert.equal(await code(deleteDraft(ctx, ev.id)), "HAS_GUESTS");
  });
});
