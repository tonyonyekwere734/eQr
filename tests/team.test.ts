import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import { db } from "@/lib/db";
import { outbox } from "@/lib/mail";
import { createAccount } from "@/modules/accounts/accounts";
import {
  TeamError, acceptInvitation, createInvitation, leaveOrganization, listTeam, removeMember, revokeInvitation, updateMember,
  type TeamCtx,
} from "@/modules/team/team";
import { resetDb } from "./helpers";

const PW = "Lagos#2027";
const BASE = "http://localhost:3000";
let n = 0;
const person = (name: string, org?: string) => createAccount({ name, email: `${name.toLowerCase()}${++n}@example.com`, password: PW, organizationName: org });
const ctxOf = async (userId: string, organizationId: string): Promise<TeamCtx> => {
  const m = await db.member.findFirstOrThrow({ where: { userId, organizationId, status: "ACTIVE" } });
  return { organizationId, memberId: m.id, userId };
};
const code = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e instanceof TeamError ? e.code : "other"; }
  return "none";
};
const tokenOf = (link: string) => link.split("/invite/")[1];

async function setup() {
  const owner = await person("Ada", "Grace Camp");
  const orgId = owner.organization!.id;
  const ownerCtx = await ctxOf(owner.user.id, orgId);
  // invite a person with this role and have them accept
  async function join(role: "OWNER" | "MANAGER" | "GATE_STAFF", grants: { permission: string }[] = [], by: TeamCtx = ownerCtx) {
    const p = await person(`P${n}`);
    const inv = await createInvitation(by, { role, email: p.user.email, grants }, BASE);
    await acceptInvitation(p.user.id, tokenOf(inv.link));
    return { user: p.user, ctx: await ctxOf(p.user.id, orgId) };
  }
  return { owner, orgId, ownerCtx, join };
}

beforeEach(async () => {
  await resetDb();
  outbox.length = 0;
});

describe("invitations", () => {
  it("an email invitation sends an email with a link, and only the right account can accept it", async () => {
    const { ownerCtx, orgId } = await setup();
    const p = await person("Bola");
    const other = await person("Chidi");
    const inv = await createInvitation(ownerCtx, { role: "MANAGER", email: p.user.email }, BASE);
    assert.equal(outbox.length, 1);
    assert.ok(outbox[0].text.includes(inv.link));
    assert.equal(await code(acceptInvitation(other.user.id, tokenOf(inv.link))), "WRONG_ACCOUNT");
    await acceptInvitation(p.user.id, tokenOf(inv.link));
    assert.equal((await db.member.findFirstOrThrow({ where: { userId: p.user.id, organizationId: orgId } })).role, "MANAGER");
  });

  it("a link works once only", async () => {
    const { ownerCtx } = await setup();
    const inv = await createInvitation(ownerCtx, { role: "GATE_STAFF" }, BASE);
    const a = await person("Bola");
    const b = await person("Chidi");
    await acceptInvitation(a.user.id, tokenOf(inv.link));
    assert.equal(await code(acceptInvitation(b.user.id, tokenOf(inv.link))), "INVALID");
  });

  it("two people racing for one link: exactly one gets in", async () => {
    const { ownerCtx, orgId } = await setup();
    const inv = await createInvitation(ownerCtx, { role: "GATE_STAFF" }, BASE);
    const a = await person("Bola");
    const b = await person("Chidi");
    const results = await Promise.all([a, b].map((p) => code(acceptInvitation(p.user.id, tokenOf(inv.link)))));
    assert.equal(results.filter((r) => r === "none").length, 1);
    assert.equal(await db.member.count({ where: { organizationId: orgId, role: "GATE_STAFF" } }), 1);
  });

  it("expired and revoked invitations cannot be accepted", async () => {
    const { ownerCtx } = await setup();
    const p = await person("Bola");
    const old = await createInvitation(ownerCtx, { role: "MANAGER", email: p.user.email }, BASE);
    await db.invitation.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal(await code(acceptInvitation(p.user.id, tokenOf(old.link))), "INVALID");
    const fresh = await createInvitation(ownerCtx, { role: "MANAGER", email: p.user.email }, BASE);
    await revokeInvitation(ownerCtx, fresh.id);
    assert.equal(await code(acceptInvitation(p.user.id, tokenOf(fresh.link))), "INVALID");
  });

  it("owner invitations must name an email address", async () => {
    const { ownerCtx } = await setup();
    assert.equal(await code(createInvitation(ownerCtx, { role: "OWNER" }, BASE)), "INVALID");
  });

  it("is void if the sender lost their authority before it was accepted", async () => {
    const { ownerCtx, join } = await setup();
    const lead = await join("MANAGER", [{ permission: "team.manage" }]);
    const inv = await createInvitation(lead.ctx, { role: "GATE_STAFF" }, BASE);
    await removeMember(ownerCtx, lead.ctx.memberId);
    const p = await person("Bola");
    assert.equal(await code(acceptInvitation(p.user.id, tokenOf(inv.link))), "INVALID");
  });

  it("a removed person can be invited again", async () => {
    const { ownerCtx, join, orgId } = await setup();
    const m = await join("MANAGER");
    await removeMember(ownerCtx, m.ctx.memberId);
    const inv = await createInvitation(ownerCtx, { role: "GATE_STAFF", email: m.user.email }, BASE);
    await acceptInvitation(m.user.id, tokenOf(inv.link));
    const row = await db.member.findFirstOrThrow({ where: { userId: m.user.id, organizationId: orgId } });
    assert.equal(row.status, "ACTIVE");
    assert.equal(row.role, "GATE_STAFF");
  });

  it("a suspended person cannot get back in through a new invitation", async () => {
    const { ownerCtx, join } = await setup();
    const m = await join("MANAGER");
    await updateMember(ownerCtx, m.ctx.memberId, { status: "SUSPENDED" });
    const inv = await createInvitation(ownerCtx, { role: "MANAGER", email: m.user.email }, BASE);
    assert.equal(await code(acceptInvitation(m.user.id, tokenOf(inv.link))), "SUSPENDED");
  });
});

describe("owners", () => {
  it("allows at most three owners, counting pending invitations", async () => {
    const { ownerCtx, join } = await setup();
    await join("OWNER");
    await join("OWNER");
    assert.equal(await code(createInvitation(ownerCtx, { role: "OWNER", email: "x@example.com" }, BASE)), "FORBIDDEN");
  });

  it("two pending owner invitations cannot together exceed the limit", async () => {
    const { ownerCtx, join } = await setup();
    await join("OWNER");
    await createInvitation(ownerCtx, { role: "OWNER", email: "a@example.com" }, BASE);
    assert.equal(await code(createInvitation(ownerCtx, { role: "OWNER", email: "b@example.com" }, BASE)), "FORBIDDEN");
  });

  it("a co-owner cannot add owners or touch the primary owner; the primary owner can reverse their changes", async () => {
    const { ownerCtx, join } = await setup();
    const co = await join("OWNER");
    const mgr = await join("MANAGER");
    assert.equal(await code(createInvitation(co.ctx, { role: "OWNER", email: "x@example.com" }, BASE)), "FORBIDDEN");
    assert.equal(await code(removeMember(co.ctx, ownerCtx.memberId)), "FORBIDDEN");
    await updateMember(co.ctx, mgr.ctx.memberId, { status: "SUSPENDED" });
    await updateMember(ownerCtx, mgr.ctx.memberId, { status: "ACTIVE" });
    assert.equal((await db.member.findUniqueOrThrow({ where: { id: mgr.ctx.memberId } })).status, "ACTIVE");
    await updateMember(ownerCtx, co.ctx.memberId, { role: "MANAGER" });
    assert.equal((await db.member.findUniqueOrThrow({ where: { id: co.ctx.memberId } })).role, "MANAGER");
  });

  it("the primary owner can never leave, be removed or be suspended", async () => {
    const { ownerCtx, join } = await setup();
    const co = await join("OWNER");
    assert.equal(await code(leaveOrganization(ownerCtx)), "FORBIDDEN");
    assert.equal(await code(updateMember(co.ctx, ownerCtx.memberId, { status: "SUSPENDED" })), "FORBIDDEN");
  });

  it("a co-owner can leave, and the organization still has an owner", async () => {
    const { ownerCtx, join, orgId } = await setup();
    const co = await join("OWNER");
    await leaveOrganization(co.ctx);
    assert.equal(await db.member.count({ where: { organizationId: orgId, role: "OWNER", status: "ACTIVE" } }), 1);
    assert.equal((await listTeam(ownerCtx)).members.length, 1);
  });

  it("the database allows only one primary owner per organization", async () => {
    const { orgId, join } = await setup();
    const co = await join("OWNER");
    await assert.rejects(db.member.update({ where: { id: co.ctx.memberId }, data: { isPrimary: true } }));
    assert.equal(await db.member.count({ where: { organizationId: orgId, isPrimary: true } }), 1);
  });
});

describe("permissions of team members", () => {
  it("a team manager can invite within their own permissions only", async () => {
    const { join } = await setup();
    const lead = await join("MANAGER", [{ permission: "team.manage" }]);
    assert.equal(await code(createInvitation(lead.ctx, { role: "MANAGER", grants: [{ permission: "finance.view" }] }, BASE)), "FORBIDDEN");
    await createInvitation(lead.ctx, { role: "MANAGER", grants: [{ permission: "events.manage" }] }, BASE);
  });

  it("an ordinary manager and gate staff cannot see or change the team", async () => {
    const { join } = await setup();
    const mgr = await join("MANAGER");
    const gate = await join("GATE_STAFF");
    assert.equal(await code(listTeam(mgr.ctx)), "FORBIDDEN");
    assert.equal(await code(updateMember(gate.ctx, mgr.ctx.memberId, { status: "SUSPENDED" })), "FORBIDDEN");
    assert.equal(await code(createInvitation(mgr.ctx, { role: "GATE_STAFF" }, BASE)), "FORBIDDEN");
  });

  it("event-limited permissions are stored for events of this organization only", async () => {
    const { ownerCtx, join } = await setup();
    const g = await join("GATE_STAFF");
    assert.equal(await code(updateMember(ownerCtx, g.ctx.memberId, { grants: [{ permission: "gate.scan", eventId: "not-an-event" }] })), "INVALID");
  });

  it("removing someone keeps their history and ends their access", async () => {
    const { ownerCtx, join } = await setup();
    const m = await join("MANAGER");
    await removeMember(ownerCtx, m.ctx.memberId);
    assert.equal((await db.member.findUniqueOrThrow({ where: { id: m.ctx.memberId } })).status, "REVOKED");
    assert.ok(await db.auditLog.count({ where: { action: "team.remove_member" } }));
  });
});
