import { has, orgWidePermissions, type Actor, type Grant, type Role, type MemberStatus } from "@/lib/permissions";

// The approved ownership rules, kept in one place so they can be tested without a database:
// - up to three owners; the first creator is the primary owner
// - only the primary owner adds, removes or demotes owners, and can do anything a co-owner can do
// - nobody can act on the primary owner; there is no transfer yet (it needs administrator approval later)
// - an organization always keeps at least one active owner
// - nobody can give away more than they hold
export const MAX_OWNERS = 3;

export type Target = { role: Role; status: MemberStatus; isPrimary: boolean; grants: readonly Grant[] };
export type Decision = { ok: true } | { ok: false; reason: string };
const yes: Decision = { ok: true };
const no = (reason: string): Decision => ({ ok: false, reason });

const isActiveOwner = (a: Actor) => a.status === "ACTIVE" && a.role === "OWNER";
const canManageTeam = (a: Actor) => isActiveOwner(a) || has(a, "team.manage");

export const withinCeiling = (actor: Actor, grants: readonly Grant[]) => {
  if (isActiveOwner(actor)) return true;
  const mine = new Set(orgWidePermissions(actor));
  return grants.every((g) => (g.eventId ? has(actor, g.permission, g.eventId) : mine.has(g.permission)));
};

export function canInvite(
  actor: Actor,
  role: Role,
  grants: readonly Grant[],
  owners: { active: number; pendingInvites: number },
): Decision {
  if (actor.status !== "ACTIVE") return no("You do not have permission.");
  if (role === "OWNER") {
    if (!actor.isPrimary) return no("Only the primary owner can add owners.");
    if (owners.active + owners.pendingInvites >= MAX_OWNERS) return no(`An organization can have at most ${MAX_OWNERS} owners.`);
    return yes;
  }
  if (!canManageTeam(actor)) return no("You do not have permission to invite people.");
  if (!withinCeiling(actor, grants)) return no("You cannot give permissions you do not hold yourself.");
  return yes;
}

// Suspend, reinstate, remove, or change the permissions of another member
export function canActOnMember(actor: Actor, target: Target, isSelf: boolean): Decision {
  if (actor.status !== "ACTIVE") return no("You do not have permission.");
  if (isSelf) return no("You cannot change your own access.");
  if (target.isPrimary) return no("The primary owner's access cannot be changed.");
  if (target.role === "OWNER") return actor.isPrimary ? yes : no("Only the primary owner can change another owner.");
  if (!canManageTeam(actor)) return no("You do not have permission to manage the team.");
  // A team manager cannot act on someone who also manages the team: that is for owners
  if (!isActiveOwner(actor) && has({ ...target, status: "ACTIVE" }, "team.manage")) {
    return no("Only an owner can change someone who manages the team.");
  }
  return yes;
}

export function canChangeRole(
  actor: Actor, target: Target, newRole: Role, isSelf: boolean, owners: { active: number; pendingInvites: number },
): Decision {
  const base = canActOnMember(actor, target, isSelf);
  if (!base.ok) return base;
  if (newRole === target.role) return yes;
  if (newRole === "OWNER") {
    if (!actor.isPrimary) return no("Only the primary owner can add owners.");
    if (owners.active + owners.pendingInvites >= MAX_OWNERS) return no(`An organization can have at most ${MAX_OWNERS} owners.`);
  }
  return yes;
}

// Would removing, suspending or demoting this member leave the organization without an active owner?
export const leavesNoOwner = (target: Target, activeOwners: number) =>
  target.role === "OWNER" && target.status === "ACTIVE" && activeOwners <= 1;

export function canLeave(self: Target, activeOwners: number): Decision {
  if (self.isPrimary) return no("The primary owner cannot leave until ownership is transferred.");
  if (leavesNoOwner(self, activeOwners)) return no("An organization must keep at least one active owner.");
  return yes;
}
