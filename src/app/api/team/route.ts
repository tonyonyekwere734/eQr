import { NextResponse } from "next/server";
import { listTeam } from "@/modules/team/team";
import { fail, teamCtx, unauthorized } from "@/modules/team/http";

export async function GET() {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  try { return NextResponse.json(await listTeam(ctx)); } catch (e) { return fail(e); }
}
