import { NextResponse } from "next/server";
import { z } from "zod";
import { deleteDepartment, renameDepartment } from "@/modules/team/team";
import { fail, teamCtx, unauthorized } from "@/modules/team/http";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  const parsed = z.object({ name: z.string().max(80) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Give the department a name." }, { status: 400 });
  try {
    await renameDepartment(ctx, (await params).id, parsed.data.name);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  try {
    await deleteDepartment(ctx, (await params).id);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
