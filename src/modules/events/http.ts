import { NextResponse } from "next/server";
import { getContext } from "@/lib/auth";
import { has, type Permission } from "@/lib/permissions";
import { EventError, type EventCtx } from "@/modules/events/eventEdit";

// Who is acting, and do they hold the permission for this event? Returns the context or an error response.
export async function eventsAuth(permission: Permission, eventId: string): Promise<{ ctx: EventCtx } | { error: NextResponse }> {
  const c = await getContext();
  if (!c) return { error: NextResponse.json({ error: "Please log in again." }, { status: 401 }) };
  const actor = { role: c.role, status: "ACTIVE" as const, isPrimary: c.isPrimary, grants: c.grants };
  if (!has(actor, permission, eventId)) return { error: NextResponse.json({ error: "You do not have permission." }, { status: 403 }) };
  return { ctx: { organizationId: c.organizationId, userId: c.userId } };
}

export function eventFail(e: unknown) {
  if (e instanceof EventError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
  throw e;
}
