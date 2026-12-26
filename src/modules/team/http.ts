import { NextResponse } from "next/server";
import { getContext } from "@/lib/auth";
import { TeamError, type TeamCtx } from "@/modules/team/team";

// Shared by the team routes: who is acting, and how team errors are shown
export async function teamCtx(): Promise<TeamCtx | null> {
  const ctx = await getContext();
  return ctx ? { organizationId: ctx.organizationId, memberId: ctx.memberId, userId: ctx.userId } : null;
}
export const unauthorized = () => NextResponse.json({ error: "Please log in again." }, { status: 401 });
export function fail(e: unknown) {
  if (e instanceof TeamError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
  throw e;
}
