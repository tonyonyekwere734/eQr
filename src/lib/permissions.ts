// What a person in an organization may do. A role gives a baseline; extra permissions can be granted to one
// person, for the whole organization or for a single event. Departments never grant permissions.
export type Role = "OWNER" | "MANAGER" | "GATE_STAFF";
export type MemberStatus = "INVITED" | "ACTIVE" | "SUSPENDED" | "REVOKED";

export const PERMISSIONS = [
  "events.manage",
  "tickets.manage",
  "registrations.view",
  "registrations.manage",
  "team.manage",
  "finance.view",
  "gate.scan",
  "gate.lookup",
  "gate.checkin",
  "gate.view_attendee",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const PERMISSION_LABELS: Record<Permission, string> = {
  "events.manage": "Create, edit and publish events",
  "tickets.manage": "Manage ticket categories and inventory",
  "registrations.view": "View registrations and guests",
  "registrations.manage": "Approve or decline registrations",
  "team.manage": "Invite and manage non-owner team members",
  "finance.view": "View transactions and settlements",
  "gate.scan": "Scan and validate QR codes",
  "gate.lookup": "Look guests up manually",
  "gate.checkin": "Check guests in",
  "gate.view_attendee": "See attendee details needed at the gate",
};

// Owners hold every permission. Payout settings are owner-only and are not a grantable permission.
export const ROLE_BASELINE: Record<Role, readonly Permission[]> = {
  OWNER: PERMISSIONS,
  MANAGER: ["events.manage", "tickets.manage", "registrations.view", "registrations.manage"],
  GATE_STAFF: ["gate.scan", "gate.lookup", "gate.checkin", "gate.view_attendee"],
};

export type Grant = { permission: Permission; eventId?: string | null };
export type Actor = { role: Role; status: MemberStatus; isPrimary: boolean; grants: readonly Grant[] };

export const isPermission = (v: unknown): v is Permission => typeof v === "string" && (PERMISSIONS as readonly string[]).includes(v);

// Does this person hold the permission, optionally for a specific event?
export function has(actor: Actor, permission: Permission, eventId?: string | null): boolean {
  if (actor.status !== "ACTIVE") return false;
  if (actor.role === "OWNER") return true;
  if (ROLE_BASELINE[actor.role].includes(permission)) return true;
  return actor.grants.some((g) => g.permission === permission && (!g.eventId || g.eventId === eventId));
}

// Organization-wide permissions only (what someone can pass on without naming an event)
export function orgWidePermissions(actor: Actor): Permission[] {
  if (actor.status !== "ACTIVE") return [];
  return PERMISSIONS.filter((p) => actor.role === "OWNER" || ROLE_BASELINE[actor.role].includes(p) || actor.grants.some((g) => g.permission === p && !g.eventId));
}
