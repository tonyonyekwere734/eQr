import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import { db } from "@/lib/db";
import { createAccount } from "@/modules/accounts/accounts";
import {
  TeamError, acceptInvitation, createDepartment, createInvitation, deleteDepartment, listTeam, renameDepartment, setMemberDepartment, type TeamCtx,
} from "@/modules/team/team";
import { has } from "@/lib/permissions";
import { resetDb } from "./helpers";

const PW = "Lagos#2027";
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
  async function join(role: "MANAGER" | "GATE_STAFF", grants: { permission: string }[] = []) {
    const p = await person(`P${n}`);
    const inv = await createInvitation(ownerCtx, { role, email: p.user.email, grants }, "http://localhost:3000");
    await acceptInvitation(p.user.id, tokenOf(inv.link));
    return { user: p.user, ctx: await ctxOf(p.user.id, orgId) };
  }
  return { owner, orgId, ownerCtx, join };
}

beforeEach(resetDb);

describe("departments", () => {
  it("can be created, renamed and listed, and names are unique per organization", async () => {
    const { ownerCtx } = await setup();
    const d = await createDepartment(ownerCtx, "  Gate   team ");
    assert.equal(d.name, "Gate team");
    assert.equal(await code(createDepartment(ownerCtx, "gate TEAM")), "DUPLICATE");
    await renameDepartment(ownerCtx, d.id, "Gate crew");
    assert.deepEqual((await listTeam(ownerCtx)).departments.map((x) => x.name), ["Gate crew"]);
  });

  it("rejects empty or very long names", async () => {
    const { ownerCtx } = await setup();
    assert.equal(await code(createDepartment(ownerCtx, " ")), "INVALID");
    assert.equal(await code(createDepartment(ownerCtx, "x".repeat(41))), "INVALID");
  });

  it("different organizations can use the same department name", async () => {
    const a = await setup();
    const other = await person("Zed", "Other Org");
    const otherCtx = await ctxOf(other.user.id, other.organization!.id);
    await createDepartment(a.ownerCtx, "Finance");
    await createDepartment(otherCtx, "Finance");
  });

  it("people can be placed in a department and taken out again", async () => {
    const { ownerCtx, join } = await setup();
    const m = await join("GATE_STAFF");
    const d = await createDepartment(ownerCtx, "Gate team");
    await setMemberDepartment(ownerCtx, m.ctx.memberId, d.id);
    let team = await listTeam(ownerCtx);
    assert.equal(team.members.find((x) => x.id === m.ctx.memberId)!.departmentId, d.id);
    await setMemberDepartment(ownerCtx, m.ctx.memberId, null);
    team = await listTeam(ownerCtx);
    assert.equal(team.members.find((x) => x.id === m.ctx.memberId)!.departmentId, null);
  });

  it("deleting a department leaves its people on the team with no department", async () => {
    const { ownerCtx, join } = await setup();
    const m = await join("GATE_STAFF");
    const d = await createDepartment(ownerCtx, "Gate team");
    await setMemberDepartment(ownerCtx, m.ctx.memberId, d.id);
    await deleteDepartment(ownerCtx, d.id);
    const row = await db.member.findUniqueOrThrow({ where: { id: m.ctx.memberId } });
    assert.equal(row.departmentId, null);
    assert.equal(row.status, "ACTIVE");
  });

  it("a department from another organization cannot be used", async () => {
    const a = await setup();
    const other = await person("Zed", "Other Org");
    const otherCtx = await ctxOf(other.user.id, other.organization!.id);
    const foreign = await createDepartment(otherCtx, "Secret");
    const m = await a.join("MANAGER");
    assert.equal(await code(setMemberDepartment(a.ownerCtx, m.ctx.memberId, foreign.id)), "NOT_FOUND");
    assert.equal(await code(renameDepartment(a.ownerCtx, foreign.id, "Hacked")), "NOT_FOUND");
    assert.equal(await code(deleteDepartment(a.ownerCtx, foreign.id)), "NOT_FOUND");
  });

  it("only owners and people with the team permission can manage them", async () => {
    const { join, ownerCtx } = await setup();
    const plain = await join("MANAGER");
    const lead = await join("MANAGER", [{ permission: "team.manage" }]);
    assert.equal(await code(createDepartment(plain.ctx, "Marketing")), "FORBIDDEN");
    await createDepartment(lead.ctx, "Marketing");
    const d = (await listTeam(ownerCtx)).departments[0];
    assert.equal(await code(deleteDepartment(plain.ctx, d.id)), "FORBIDDEN");
  });

  it("never change what a person can do", async () => {
    const { ownerCtx, join } = await setup();
    const g = await join("GATE_STAFF");
    const before = await db.member.findUniqueOrThrow({ where: { id: g.ctx.memberId }, include: { permissions: true } });
    const d = await createDepartment(ownerCtx, "Finance");
    await setMemberDepartment(ownerCtx, g.ctx.memberId, d.id);
    const after = await db.member.findUniqueOrThrow({ where: { id: g.ctx.memberId }, include: { permissions: true } });
    assert.equal(after.role, before.role);
    assert.deepEqual(after.permissions, before.permissions);
    const actor = { role: after.role, status: after.status, isPrimary: after.isPrimary, grants: [] };
    assert.equal(has(actor, "finance.view"), false); // being in "Finance" grants nothing
  });
});
