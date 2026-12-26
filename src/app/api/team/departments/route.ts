import { NextResponse } from "next/server";
import { z } from "zod";
import { createDepartment } from "@/modules/team/team";
import { fail, teamCtx, unauthorized } from "@/modules/team/http";

export async function POST(req: Request) {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  const parsed = z.object({ name: z.string().max(80) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Give the department a name." }, { status: 400 });
  try { return NextResponse.json(await createDepartment(ctx, parsed.data.name)); } catch (e) { return fail(e); }
}
