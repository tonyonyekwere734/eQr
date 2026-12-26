import { NextResponse } from "next/server";
import { leaveOrganization } from "@/modules/team/team";
import { fail, teamCtx, unauthorized } from "@/modules/team/http";

export async function POST() {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  try {
    await leaveOrganization(ctx);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
