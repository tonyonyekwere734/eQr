import { NextResponse } from "next/server";
import { z } from "zod";
import { setMemberDepartment } from "@/modules/team/team";
import { fail, teamCtx, unauthorized } from "@/modules/team/http";

// Put a person in a department, or take them out (departmentId: null)
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  const parsed = z.object({ departmentId: z.string().nullable() }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the details." }, { status: 400 });
  try {
    await setMemberDepartment(ctx, (await params).id, parsed.data.departmentId);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
