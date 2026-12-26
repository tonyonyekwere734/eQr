import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { registerForEvent } from "@/modules/registrations/register";
import { decideRegistration } from "@/modules/registrations/decide";
import { guest, makeEvent, makeInvite, makeMember, makeOrg, makeTicketType, resetDb } from "./helpers";

beforeEach(resetDb);

const register = (eventId: string, ticketTypeId: string, extra: { email?: string; inviteCode?: string } = {}) =>
  registerForEvent({ eventId, ticketTypeId, ...guest({ email: extra.email }), inviteCode: extra.inviteCode });

describe("ticket stock under simultaneous requests", () => {
  it("sells the last ticket to exactly one of many buyers", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id, { quantity: 1 });

    const results = await Promise.all(Array.from({ length: 8 }, () => register(ev.id, tt.id)));

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok && r.code === "SOLD_OUT")).toHaveLength(7);
    expect((await db.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(1);
    expect(await db.ticket.count()).toBe(1);
    expect(await db.registration.count()).toBe(1);
  });
});

describe("duplicate registrations", () => {
  it("lets one of two identical simultaneous requests through", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);

    const results = await Promise.all([
      register(ev.id, tt.id, { email: "same@example.com" }),
      register(ev.id, tt.id, { email: "same@example.com" }),
    ]);

    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ code: "ALREADY" });
    expect(await db.registration.count()).toBe(1);
    expect(await db.ticket.count()).toBe(1);
    expect((await db.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(1);
  });

  it("rejects a second registration with the same email later", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);
    expect((await register(ev.id, tt.id, { email: "a@example.com" })).ok).toBe(true);
    expect(await register(ev.id, tt.id, { email: "A@Example.com" })).toMatchObject({ ok: false, code: "ALREADY" });
  });
});

describe("invitation links", () => {
  it("never lets a link go over its limit", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);
    const link = await makeInvite(ev.id, { maxUses: 2 });

    const results = await Promise.all(Array.from({ length: 6 }, () => register(ev.id, tt.id, { inviteCode: link.code })));

    expect(results.filter((r) => r.ok)).toHaveLength(2);
    expect(results.filter((r) => !r.ok && r.code === "INVITE_LIMIT")).toHaveLength(4);
    expect((await db.inviteLink.findUniqueOrThrow({ where: { id: link.id } })).usedCount).toBe(2);
    expect(await db.registration.count()).toBe(2);
  });

  it("rejects paused and expired links, and unknown codes", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);
    const paused = await makeInvite(ev.id, { active: false });
    const expired = await makeInvite(ev.id, { expiresAt: new Date(Date.now() - 60_000) });

    expect(await register(ev.id, tt.id, { inviteCode: paused.code })).toMatchObject({ ok: false, code: "INVITE_INACTIVE" });
    expect(await register(ev.id, tt.id, { inviteCode: expired.code })).toMatchObject({ ok: false, code: "INVITE_EXPIRED" });
    expect(await register(ev.id, tt.id, { inviteCode: "nope" })).toMatchObject({ ok: false, code: "INVITE_INACTIVE" });
    expect(await db.registration.count()).toBe(0);
  });

  it("does not use up a slot or stock when the registration fails", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id, { quantity: 1 });
    const link = await makeInvite(ev.id, { maxUses: 5 });

    await register(ev.id, tt.id); // takes the only ticket
    const second = await register(ev.id, tt.id, { inviteCode: link.code });

    expect(second).toMatchObject({ ok: false, code: "SOLD_OUT" });
    expect((await db.inviteLink.findUniqueOrThrow({ where: { id: link.id } })).usedCount).toBe(0);
  });
});

describe("approval flow", () => {
  it("holds a request, releases the invite slot on decline, and keeps declined people declined", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);
    const link = await makeInvite(ev.id, { maxUses: 3, forceApproval: true });

    const r = await register(ev.id, tt.id, { inviteCode: link.code, email: "vip@example.com" });
    expect(r).toMatchObject({ ok: true, status: "PENDING_APPROVAL" });
    expect(await db.ticket.count()).toBe(0);
    expect((await db.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).sold).toBe(0);
    expect((await db.inviteLink.findUniqueOrThrow({ where: { id: link.id } })).usedCount).toBe(1);

    const reg = await db.registration.findFirstOrThrow();
    expect(await decideRegistration(ctx, reg.id, "DECLINE")).toEqual({ ok: true });
    expect((await db.inviteLink.findUniqueOrThrow({ where: { id: link.id } })).usedCount).toBe(0);
    expect(await decideRegistration(ctx, reg.id, "APPROVE")).toMatchObject({ ok: false, code: "DECIDED" });
    expect(await register(ev.id, tt.id, { email: "vip@example.com" })).toMatchObject({ ok: false, code: "DECLINED" });
  });

  it("approving issues a ticket; approving the last ticket twice only works once", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const ev = await makeEvent(org.id, { registrationMode: "APPROVAL" });
    const tt = await makeTicketType(ev.id, { quantity: 1 });

    await register(ev.id, tt.id);
    await register(ev.id, tt.id);
    const regs = await db.registration.findMany();
    expect(regs).toHaveLength(2);

    const outcomes = await Promise.all(regs.map((r) => decideRegistration(ctx, r.id, "APPROVE")));
    expect(outcomes.filter((o) => o.ok)).toHaveLength(1);
    expect(outcomes.filter((o) => !o.ok && o.code === "SOLD_OUT")).toHaveLength(1);
    expect(await db.ticket.count()).toBe(1);
  });

  it("does not let another organization decide a request", async () => {
    const org = await makeOrg();
    const other = await makeOrg("Other Org");
    const { ctx: otherCtx } = await makeMember(other.id);
    const ev = await makeEvent(org.id, { registrationMode: "APPROVAL" });
    const tt = await makeTicketType(ev.id);
    await register(ev.id, tt.id);
    const reg = await db.registration.findFirstOrThrow();

    expect(await decideRegistration(otherCtx, reg.id, "APPROVE")).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect((await db.registration.findUniqueOrThrow({ where: { id: reg.id } })).status).toBe("PENDING_APPROVAL");
  });
});

describe("what can be registered for", () => {
  it("refuses unpublished events, closed events and paid tickets (for now)", async () => {
    const org = await makeOrg();
    const draft = await makeEvent(org.id, { status: "DRAFT" });
    const live = await makeEvent(org.id);
    const free = await makeTicketType(draft.id);
    const paid = await makeTicketType(live.id, { priceMinor: 500_000 });

    expect(await register(draft.id, free.id)).toMatchObject({ ok: false, code: "NOT_AVAILABLE" });
    expect(await register(live.id, paid.id)).toMatchObject({ ok: false, code: "PAID_UNAVAILABLE" });
    expect(await register(live.id, free.id)).toMatchObject({ ok: false, code: "NOT_AVAILABLE" }); // ticket belongs to another event
  });
});
