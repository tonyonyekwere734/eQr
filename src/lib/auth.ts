import { cache } from "react";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getSessionRecord } from "@/lib/session";
import {
  isPermission,
  type Permission,
} from "@/lib/permissions";

// Who is logged in, and which organizations they can act for.
export const getAuth = cache(async () => {
  const session = await getSessionRecord();
  if (!session) return null;

  const user = await db.user.findUnique({
    where: { id: session.userId },
  });

  if (!user) return null;

  const memberships = await db.member.findMany({
    where: { userId: user.id, status: "ACTIVE" },
    include: {
      organization: true,
      permissions: true,
    },
    orderBy: { createdAt: "asc" },
  });

  return { session, user, memberships };
});

// The organization this request acts for.
export const getContext = cache(async () => {
  const auth = await getAuth();
  if (!auth) return null;

  const { session, user, memberships } = auth;

  const chosen =
    memberships.find(
      (m) => m.organizationId === session.activeOrganizationId
    ) ??
    (memberships.length === 1 ? memberships[0] : undefined);

  if (!chosen) return null;

  return {
    sessionId: session.id,
    userId: user.id,
    userName: user.name,
    memberId: chosen.id,
    organizationId: chosen.organizationId,
    organizationName: chosen.organization.name,
    role: chosen.role,

    isPrimary: chosen.isPrimary,

    grants: chosen.permissions
      .filter((p) => isPermission(p.permission))
      .map((p) => ({
        permission: p.permission as Permission,
        eventId: p.eventId,
      })),

    organizations: memberships.map((m) => ({
      id: m.organizationId,
      name: m.organization.name,
      role: m.role,
    })),
  };
});

export async function requireAuth() {
  const auth = await getAuth();

  if (!auth) redirect("/login");

  return auth;
}

export async function requireContext() {
  await requireAuth();

  const ctx = await getContext();

  if (!ctx) redirect("/dashboard/organizations");

  return ctx;
}