import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { has, orgWidePermissions, type Actor } from "@/lib/permissions";
import { MAX_OWNERS, canActOnMember, canChangeRole, canInvite, canLeave, leavesNoOwner, withinCeiling, type Target } from "@/lib/teamRules";

const primary: Actor & Target = { role: "OWNER", status: "ACTIVE", isPrimary: true, grants: [] };
const coOwner: Actor & Target = { role: "OWNER", status: "ACTIVE", isPrimary: false, grants: [] };
const manager: Actor & Target = { role: "MANAGER", status: "ACTIVE", isPrimary: false, grants: [] };
const lead: Actor & Target = { role: "MANAGER", status: "ACTIVE", isPrimary: false, grants: [{ permission: "team.manage" }] };
const gate: Actor & Target = { role: "GATE_STAFF", status: "ACTIVE", isPrimary: false, grants: [] };
const none = { active: 1, pendingInvites: 0 };

describe("permissions", () => {
  it("owners hold everything", () => assert.ok(has(primary, "finance.view") && has(coOwner, "gate.scan")));
  it("a manager gets the event basics but not finance or team control", () => {
    assert.ok(has(manager, "events.manage"));
    assert.equal(has(manager, "finance.view"), false);
    assert.equal(has(manager, "team.manage"), false);
  });
  it("gate staff can scan but not manage events", () => {
    assert.ok(has(gate, "gate.scan"));
    assert.equal(has(gate, "events.manage"), false);
  });
  it("an extra grant works for the whole organization or only for one event", () => {
    const all: Actor = { ...manager, grants: [{ permission: "finance.view" }] };
    const one: Actor = { ...manager, grants: [{ permission: "gate.scan", eventId: "evt1" }] };
    assert.ok(has(all, "finance.view", "any"));
    assert.ok(has(one, "gate.scan", "evt1"));
    assert.equal(has(one, "gate.scan", "evt2"), false);
    assert.equal(has(one, "gate.scan"), false);
  });
  it("suspended or removed members hold nothing", () => {
    assert.equal(has({ ...primary, status: "SUSPENDED" }, "events.manage"), false);
    assert.deepEqual(orgWidePermissions({ ...manager, status: "REVOKED" }), []);
  });
});

describe("inviting", () => {
  it("only the primary owner can invite owners, up to three in total", () => {
    assert.equal(canInvite(primary, "OWNER", [], none).ok, true);
    assert.equal(canInvite(coOwner, "OWNER", [], none).ok, false);
    assert.equal(canInvite(primary, "OWNER", [], { active: 2, pendingInvites: 1 }).ok, false);
    assert.equal(MAX_OWNERS, 3);
  });
  it("owners and team managers can invite managers and gate staff; others cannot", () => {
    assert.ok(canInvite(coOwner, "MANAGER", [], none).ok);
    assert.ok(canInvite(lead, "GATE_STAFF", [], none).ok);
    assert.equal(canInvite(manager, "GATE_STAFF", [], none).ok, false);
    assert.equal(canInvite(gate, "MANAGER", [], none).ok, false);
  });
  it("nobody can pass on permissions they do not hold", () => {
    assert.equal(canInvite(lead, "MANAGER", [{ permission: "finance.view" }], none).ok, false);
    assert.ok(canInvite(lead, "MANAGER", [{ permission: "events.manage" }], none).ok);
    assert.ok(canInvite(coOwner, "MANAGER", [{ permission: "finance.view" }], none).ok);
    assert.equal(withinCeiling(lead, [{ permission: "events.manage", eventId: "e1" }]), true);
    assert.equal(withinCeiling(lead, [{ permission: "gate.scan", eventId: "e1" }]), false);
  });
});

describe("acting on members", () => {
  it("nobody can touch the primary owner", () => {
    assert.equal(canActOnMember(coOwner, primary, false).ok, false);
    assert.equal(canActOnMember(primary, primary, true).ok, false);
  });
  it("the primary owner can act on any other member, including co-owners", () => {
    assert.ok(canActOnMember(primary, coOwner, false).ok);
    assert.ok(canActOnMember(primary, manager, false).ok);
  });
  it("a co-owner cannot touch another owner but can manage non-owners", () => {
    assert.equal(canActOnMember(coOwner, { ...coOwner }, false).ok, false);
    assert.ok(canActOnMember(coOwner, manager, false).ok);
  });
  it("nobody changes their own access", () => assert.equal(canActOnMember(coOwner, coOwner, true).ok, false));
  it("a team manager can manage gate staff and managers, but not another team manager", () => {
    assert.ok(canActOnMember(lead, gate, false).ok);
    assert.ok(canActOnMember(lead, manager, false).ok);
    assert.equal(canActOnMember(lead, { ...lead }, false).ok, false);
    assert.ok(canActOnMember(coOwner, { ...lead }, false).ok);
  });
  it("an ordinary manager cannot manage the team at all", () => assert.equal(canActOnMember(manager, gate, false).ok, false));
});

describe("changing roles", () => {
  it("only the primary owner promotes to owner, within the limit", () => {
    assert.ok(canChangeRole(primary, manager, "OWNER", false, none).ok);
    assert.equal(canChangeRole(coOwner, manager, "OWNER", false, none).ok, false);
    assert.equal(canChangeRole(primary, manager, "OWNER", false, { active: 3, pendingInvites: 0 }).ok, false);
  });
  it("only the primary owner demotes a co-owner", () => {
    assert.ok(canChangeRole(primary, coOwner, "MANAGER", false, none).ok);
    assert.equal(canChangeRole(coOwner, { ...coOwner }, "MANAGER", false, none).ok, false);
  });
});

describe("keeping an owner", () => {
  it("detects the last active owner", () => {
    assert.ok(leavesNoOwner(coOwner, 1));
    assert.equal(leavesNoOwner(coOwner, 2), false);
    assert.equal(leavesNoOwner(manager, 1), false);
  });
  it("the primary owner cannot leave until transfer exists; others can", () => {
    assert.equal(canLeave(primary, 2).ok, false);
    assert.ok(canLeave(coOwner, 2).ok);
    assert.equal(canLeave(coOwner, 1).ok, false);
    assert.ok(canLeave(manager, 1).ok);
  });
});
