import { createHash, randomBytes } from "node:crypto";
import { Prisma, type MemberRole, type MembershipStatus } from "../../generated/prisma/client";
import { db } from "@/lib/db";
import { normalizeEmail } from "@/lib/identifier";
import { sendMail } from "@/lib/mail";
import { has, isPermission, type Actor, type Grant, type Permission } from "@/lib/permissions";
import { canActOnMember, canChangeRole, canInvite, canLeave, leavesNoOwner, withinCeiling, type Target } from "@/lib/teamRules";

export class TeamError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

type Tx = Prisma.TransactionClient;
export type TeamCtx = { organizationId: string; memberId: string; userId: string };

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const DAY = 86_400_000;

// Team changes for one organization run one at a time, so two owners cannot both take the last owner slot.
const lockOrg = (tx: Tx, organizationId: string) => tx.$queryRaw`SELECT "id" FROM "Organization" WHERE "id" = ${organizationId} FOR UPDATE`;

type MemberWithGrants = { role: MemberRole; status: MembershipStatus; isPrimary: boolean; permissions: { permission: string; eventId: string | null }[] };
const toActor = (m: MemberWithGrants): Actor & Target => ({
  role: m.role,
  status: m.status,
  isPrimary: m.isPrimary,
  grants: m.permissions.filter((p) => isPermission(p.permission)).map((p) => ({ permission: p.permission as Permission, eventId: p.eventId })),
});

async function loadActor(tx: Tx, ctx: TeamCtx) {
  const m = await tx.member.findFirst({ where: { id: ctx.memberId, organizationId: ctx.organizationId }, include: { permissions: true } });
  if (!m || m.status !== "ACTIVE") throw new TeamError("FORBIDDEN", "You do not have permission.", 403);
  return { member: m, actor: toActor(m) };
}

async function ownerCounts(tx: Tx, organizationId: string) {
  const [active, pendingInvites] = await Promise.all([
    tx.member.count({ where: { organizationId, role: "OWNER", status: "ACTIVE" } }),
    tx.invitation.count({ where: { organizationId, role: "OWNER", status: "PENDING", expiresAt: { gt: new Date() } } }),
  ]);
  return { active, pendingInvites };
}

function need(d: { ok: true } | { ok: false; reason: string }) {
  if (!d.ok) throw new TeamError("FORBIDDEN", d.reason, 403);
}

// Permissions must be known ones, and any event they are limited to must belong to this organization
async function cleanGrants(tx: Tx, organizationId: string, raw: unknown): Promise<Grant[]> {
  if (!Array.isArray(raw)) return [];
  const out: Grant[] = [];
  for (const g of raw) {
    const permission = (g as { permission?: unknown })?.permission;
    const eventId = (g as { eventId?: unknown })?.eventId;
    if (!isPermission(permission)) throw new TeamError("INVALID", "One of those permissions does not exist.");
    if (eventId) {
      if (typeof eventId !== "string" || !(await tx.event.count({ where: { id: eventId, organizationId } }))) {
        throw new TeamError("INVALID", "That event does not belong to this organization.");
      }
    }
    out.push({ permission, eventId: eventId ? String(eventId) : null });
  }
  return out;
}

const scopeKey = (g: Grant) => g.eventId ?? "org";

async function audit(tx: Tx, ctx: TeamCtx, action: string, entityType: string, entityId: string, metadata?: Prisma.InputJsonValue) {
  await tx.auditLog.create({ data: { organizationId: ctx.organizationId, actorId: ctx.userId, action, entityType, entityId, metadata } });
}

// ---------- Reading the team ----------

export async function listTeam(ctx: TeamCtx) {
  const { actor } = await loadActor(db as unknown as Tx, ctx);
  if (!has(actor, "team.manage")) throw new TeamError("FORBIDDEN", "You do not have permission to see the team.", 403);
  const [members, invitations, departments] = await Promise.all([
    db.member.findMany({
      where: { organizationId: ctx.organizationId, status: { in: ["ACTIVE", "SUSPENDED"] } },
      include: { user: { select: { name: true, email: true, phone: true } }, permissions: true },
      orderBy: { createdAt: "asc" },
    }),
    db.invitation.findMany({
      where: { organizationId: ctx.organizationId, status: "PENDING", expiresAt: { gt: new Date() } },
      orderBy: { createdAt: "desc" },
    }),
    db.department.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { name: "asc" } }),
  ]);
  return {
    departments: departments.map((d) => ({ id: d.id, name: d.name })),
    members: members.map((m) => ({
      id: m.id, name: m.user.name, email: m.user.email, phone: m.user.phone, role: m.role, status: m.status, isPrimary: m.isPrimary, departmentId: m.departmentId,
      permissions: m.permissions.map((p) => ({ permission: p.permission, eventId: p.eventId })), isYou: m.id === ctx.memberId,
    })),
    invitations: invitations.map((i) => ({ id: i.id, role: i.role, email: i.email, expiresAt: i.expiresAt, createdAt: i.createdAt })),
  };
}

// ---------- Invitations ----------

export async function createInvitation(
  ctx: TeamCtx,
  input: { role: MemberRole; email?: string | null; grants?: unknown; expiresInDays?: number },
  baseUrl: string,
) {
  const email = input.email?.trim() ? normalizeEmail(input.email) : null;
  if (input.email?.trim() && !email) throw new TeamError("INVALID", "Enter a valid email address.");
  // An owner invitation always names the person, so a leaked link cannot hand out ownership
  if (input.role === "OWNER" && !email) throw new TeamError("INVALID", "Owner invitations need the person's email address.");
  const days = Math.min(30, Math.max(1, Math.floor(input.expiresInDays ?? 7)));

  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + days * DAY);

  const { invitation, orgName, inviterName } = await db.$transaction(async (tx) => {
    await lockOrg(tx, ctx.organizationId);
    const { actor, member } = await loadActor(tx, ctx);
    const grants = input.role === "OWNER" ? [] : await cleanGrants(tx, ctx.organizationId, input.grants);
    need(canInvite(actor, input.role, grants, await ownerCounts(tx, ctx.organizationId)));
    const inv = await tx.invitation.create({
      data: {
        organizationId: ctx.organizationId, invitedById: member.id, role: input.role, email,
        permissions: grants as unknown as Prisma.InputJsonValue, tokenHash: sha256(token), expiresAt,
      },
    });
    await audit(tx, ctx, "team.invite", "Invitation", inv.id, { role: input.role, email, expiresAt: expiresAt.toISOString() });
    const org = await tx.organization.findUniqueOrThrow({ where: { id: ctx.organizationId } });
    const user = await tx.user.findUniqueOrThrow({ where: { id: ctx.userId } });
    return { invitation: inv, orgName: org.name, inviterName: user.name };
  });

  const link = `${baseUrl}/invite/${token}`;
  if (email) {
    const text = `${inviterName} invited you to join ${orgName}. Accept the invitation: ${link}\nThis invitation expires on ${expiresAt.toLocaleString()}.`;
    await sendMail({ to: email, subject: `Invitation to join ${orgName}`, text });
  }
  return { id: invitation.id, link, expiresAt };
}

export async function revokeInvitation(ctx: TeamCtx, invitationId: string) {
  await db.$transaction(async (tx) => {
    await lockOrg(tx, ctx.organizationId);
    const { actor } = await loadActor(tx, ctx);
    const inv = await tx.invitation.findFirst({ where: { id: invitationId, organizationId: ctx.organizationId, status: "PENDING" } });
    if (!inv) throw new TeamError("NOT_FOUND", "That invitation was not found.", 404);
    // Owner invitations belong to the primary owner. The primary owner can reverse any invitation.
    if (inv.role === "OWNER" ? !actor.isPrimary : !(actor.role === "OWNER" || has(actor, "team.manage"))) {
      throw new TeamError("FORBIDDEN", "You do not have permission.", 403);
    }
    await tx.invitation.update({ where: { id: inv.id }, data: { status: "REVOKED", revokedAt: new Date() } });
    await audit(tx, ctx, "team.invite_revoke", "Invitation", inv.id);
  });
}

// The person is signed in. The link works once, before it expires, and can never give more than the sender could.
export async function acceptInvitation(userId: string, token: string) {
  const inv = await db.invitation.findUnique({ where: { tokenHash: sha256(token) } });
  const now = new Date();
  if (!inv || inv.status !== "PENDING") throw new TeamError("INVALID", "This invitation is no longer valid.", 410);
  if (inv.expiresAt <= now) {
    await db.invitation.updateMany({ where: { id: inv.id, status: "PENDING" }, data: { status: "EXPIRED" } });
    throw new TeamError("INVALID", "This invitation has expired. Ask for a new one.", 410);
  }
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (inv.email && user.email !== inv.email) {
    throw new TeamError("WRONG_ACCOUNT", "This invitation was sent to a different email address. Sign in with that account.", 403);
  }

  return db.$transaction(async (tx) => {
    await lockOrg(tx, inv.organizationId);
    // Claim it atomically so a double click or a second device cannot use it twice
    const claimed = await tx.invitation.updateMany({
      where: { id: inv.id, status: "PENDING", expiresAt: { gt: now } },
      data: { status: "ACCEPTED", acceptedAt: now, acceptedById: userId },
    });
    if (claimed.count === 0) throw new TeamError("INVALID", "This invitation is no longer valid.", 410);

    const inviter = await tx.member.findUnique({ where: { id: inv.invitedById }, include: { permissions: true } });
    if (!inviter || inviter.status !== "ACTIVE") throw new TeamError("INVALID", "This invitation is no longer valid.", 410);
    const grants = (Array.isArray(inv.permissions) ? inv.permissions : [])
      .filter((g): g is { permission: Permission; eventId?: string | null } => isPermission((g as { permission?: unknown })?.permission))
      .map((g) => ({ permission: g.permission, eventId: g.eventId ?? null }));
    // Re-check at acceptance: the sender must still be allowed to grant this
    const ownersNow = await ownerCounts(tx, inv.organizationId);
    need(canInvite(toActor(inviter), inv.role, grants, { active: ownersNow.active, pendingInvites: 0 }));

    const existing = await tx.member.findUnique({ where: { organizationId_userId: { organizationId: inv.organizationId, userId } } });
    if (existing?.status === "ACTIVE") throw new TeamError("ALREADY_MEMBER", "You are already part of this organization.", 409);
    if (existing?.status === "SUSPENDED") throw new TeamError("SUSPENDED", "Your access to this organization is suspended.", 403);

    const member = existing
      ? await tx.member.update({ where: { id: existing.id }, data: { role: inv.role, status: "ACTIVE", isPrimary: false } })
      : await tx.member.create({ data: { organizationId: inv.organizationId, userId, role: inv.role } });
    await tx.memberPermission.deleteMany({ where: { memberId: member.id } });
    if (inv.role !== "OWNER" && grants.length) {
      await tx.memberPermission.createMany({
        data: grants.map((g) => ({ memberId: member.id, permission: g.permission, eventId: g.eventId ?? null, scopeKey: scopeKey(g) })),
        skipDuplicates: true,
      });
    }
    await tx.auditLog.create({
      data: { organizationId: inv.organizationId, actorId: userId, action: "team.join", entityType: "Member", entityId: member.id, metadata: { role: inv.role, invitationId: inv.id } },
    });
    return { organizationId: inv.organizationId, memberId: member.id };
  });
}

// ---------- Members ----------

async function loadTarget(tx: Tx, ctx: TeamCtx, memberId: string) {
  const t = await tx.member.findFirst({
    where: { id: memberId, organizationId: ctx.organizationId, status: { in: ["ACTIVE", "SUSPENDED"] } },
    include: { permissions: true },
  });
  if (!t) throw new TeamError("NOT_FOUND", "That person was not found.", 404);
  return { member: t, target: toActor(t) };
}

export async function updateMember(
  ctx: TeamCtx,
  memberId: string,
  patch: { role?: MemberRole; grants?: unknown; status?: "ACTIVE" | "SUSPENDED" },
) {
  await db.$transaction(async (tx) => {
    await lockOrg(tx, ctx.organizationId);
    const { actor } = await loadActor(tx, ctx);
    const { member, target } = await loadTarget(tx, ctx, memberId);
    const isSelf = member.id === ctx.memberId;
    need(canActOnMember(actor, target, isSelf));
    const owners = await ownerCounts(tx, ctx.organizationId);
    const before = { role: member.role, status: member.status };

    if (patch.role && patch.role !== member.role) {
      need(canChangeRole(actor, target, patch.role, isSelf, owners));
      if (leavesNoOwner(target, owners.active)) throw new TeamError("LAST_OWNER", "An organization must keep at least one active owner.", 409);
      await tx.member.update({ where: { id: member.id }, data: { role: patch.role } });
      if (patch.role === "OWNER") await tx.memberPermission.deleteMany({ where: { memberId: member.id } }); // owners hold everything
    }
    if (patch.status && patch.status !== member.status) {
      if (patch.status === "SUSPENDED" && leavesNoOwner(target, owners.active)) {
        throw new TeamError("LAST_OWNER", "An organization must keep at least one active owner.", 409);
      }
      await tx.member.update({ where: { id: member.id }, data: { status: patch.status } });
      if (patch.status === "SUSPENDED") {
        await tx.session.updateMany({ where: { userId: member.userId, activeOrganizationId: ctx.organizationId }, data: { activeOrganizationId: null } });
      }
    }
    if (patch.grants !== undefined) {
      const newRole = patch.role ?? member.role;
      const grants = newRole === "OWNER" ? [] : await cleanGrants(tx, ctx.organizationId, patch.grants);
      if (!withinCeiling(actor, grants)) throw new TeamError("FORBIDDEN", "You cannot give permissions you do not hold yourself.", 403);
      await tx.memberPermission.deleteMany({ where: { memberId: member.id } });
      if (grants.length) {
        await tx.memberPermission.createMany({
          data: grants.map((g) => ({ memberId: member.id, permission: g.permission, eventId: g.eventId ?? null, scopeKey: scopeKey(g) })),
          skipDuplicates: true,
        });
      }
    }
    await audit(tx, ctx, "team.update_member", "Member", member.id, { before, patch: { role: patch.role, status: patch.status, grants: patch.grants === undefined ? undefined : "changed" } } as Prisma.InputJsonValue);
  });
}

// History is kept: the membership is marked REVOKED, not deleted
export async function removeMember(ctx: TeamCtx, memberId: string) {
  await db.$transaction(async (tx) => {
    await lockOrg(tx, ctx.organizationId);
    const { actor } = await loadActor(tx, ctx);
    const { member, target } = await loadTarget(tx, ctx, memberId);
    need(canActOnMember(actor, target, member.id === ctx.memberId));
    const owners = await ownerCounts(tx, ctx.organizationId);
    if (leavesNoOwner(target, owners.active)) throw new TeamError("LAST_OWNER", "An organization must keep at least one active owner.", 409);
    await endMembership(tx, member.id, member.userId, ctx.organizationId);
    await audit(tx, ctx, "team.remove_member", "Member", member.id, { role: member.role });
  });
}

export async function leaveOrganization(ctx: TeamCtx) {
  await db.$transaction(async (tx) => {
    await lockOrg(tx, ctx.organizationId);
    const { member, actor } = await loadActor(tx, ctx);
    need(canLeave(actor, (await ownerCounts(tx, ctx.organizationId)).active));
    await endMembership(tx, member.id, member.userId, ctx.organizationId);
    await audit(tx, ctx, "team.leave", "Member", member.id);
  });
}

async function endMembership(tx: Tx, memberId: string, userId: string, organizationId: string) {
  await tx.member.update({ where: { id: memberId }, data: { status: "REVOKED", isPrimary: false } });
  await tx.memberPermission.deleteMany({ where: { memberId } });
  await tx.session.updateMany({ where: { userId, activeOrganizationId: organizationId }, data: { activeOrganizationId: null } });
}

// ---------- Departments ----------
// Optional labels for grouping people. They never grant permissions: what someone can do depends only on their
// role and their own permissions. Owners and people with the team permission manage them.

async function loadTeamManager(tx: Tx, ctx: TeamCtx) {
  const { actor } = await loadActor(tx, ctx);
  if (!has(actor, "team.manage")) throw new TeamError("FORBIDDEN", "You do not have permission to manage departments.", 403);
}

function cleanDepartmentName(raw: string) {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 40) throw new TeamError("INVALID", "Give the department a name of 2 to 40 characters.");
  return name;
}

const nameTaken = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export async function createDepartment(ctx: TeamCtx, rawName: string) {
  const name = cleanDepartmentName(rawName);
  try {
    return await db.$transaction(async (tx) => {
      await loadTeamManager(tx, ctx);
      const dup = await tx.department.findFirst({ where: { organizationId: ctx.organizationId, name: { equals: name, mode: "insensitive" } } });
      if (dup) throw new TeamError("DUPLICATE", "You already have a department with that name.", 409);
      const d = await tx.department.create({ data: { organizationId: ctx.organizationId, name } });
      await audit(tx, ctx, "team.department_create", "Department", d.id, { name });
      return { id: d.id, name: d.name };
    });
  } catch (e) {
    if (nameTaken(e)) throw new TeamError("DUPLICATE", "You already have a department with that name.", 409);
    throw e;
  }
}

export async function renameDepartment(ctx: TeamCtx, departmentId: string, rawName: string) {
  const name = cleanDepartmentName(rawName);
  try {
    await db.$transaction(async (tx) => {
      await loadTeamManager(tx, ctx);
      const d = await tx.department.findFirst({ where: { id: departmentId, organizationId: ctx.organizationId } });
      if (!d) throw new TeamError("NOT_FOUND", "That department was not found.", 404);
      const dup = await tx.department.findFirst({ where: { organizationId: ctx.organizationId, id: { not: d.id }, name: { equals: name, mode: "insensitive" } } });
      if (dup) throw new TeamError("DUPLICATE", "You already have a department with that name.", 409);
      await tx.department.update({ where: { id: d.id }, data: { name } });
      await audit(tx, ctx, "team.department_rename", "Department", d.id, { from: d.name, to: name });
    });
  } catch (e) {
    if (nameTaken(e)) throw new TeamError("DUPLICATE", "You already have a department with that name.", 409);
    throw e;
  }
}

// Members of a deleted department simply have no department afterwards
export async function deleteDepartment(ctx: TeamCtx, departmentId: string) {
  await db.$transaction(async (tx) => {
    await loadTeamManager(tx, ctx);
    const d = await tx.department.findFirst({ where: { id: departmentId, organizationId: ctx.organizationId } });
    if (!d) throw new TeamError("NOT_FOUND", "That department was not found.", 404);
    await tx.member.updateMany({ where: { departmentId: d.id }, data: { departmentId: null } });
    await tx.department.delete({ where: { id: d.id } });
    await audit(tx, ctx, "team.department_delete", "Department", d.id, { name: d.name });
  });
}

export async function setMemberDepartment(ctx: TeamCtx, memberId: string, departmentId: string | null) {
  await db.$transaction(async (tx) => {
    await loadTeamManager(tx, ctx);
    const m = await tx.member.findFirst({ where: { id: memberId, organizationId: ctx.organizationId, status: { in: ["ACTIVE", "SUSPENDED"] } } });
    if (!m) throw new TeamError("NOT_FOUND", "That person was not found.", 404);
    if (departmentId) {
      const d = await tx.department.findFirst({ where: { id: departmentId, organizationId: ctx.organizationId } });
      if (!d) throw new TeamError("NOT_FOUND", "That department was not found.", 404);
    }
    await tx.member.update({ where: { id: m.id }, data: { departmentId } });
    await audit(tx, ctx, "team.department_assign", "Member", m.id, { departmentId });
  });
}

