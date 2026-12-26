import { NextResponse } from "next/server";
import { z } from "zod";
import { removeMember, updateMember } from "@/modules/team/team";
import { fail, teamCtx, unauthorized } from "@/modules/team/http";

const schema = z.object({
  role: z.enum(["OWNER", "MANAGER", "GATE_STAFF"]).optional(),
  status: z.enum(["ACTIVE", "SUSPENDED"]).optional(),
  grants: z.array(z.object({ permission: z.string(), eventId: z.string().nullable().optional() })).max(40).optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the details." }, { status: 400 });
  try {
    await updateMember(ctx, (await params).id, parsed.data);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  try {
    await removeMember(ctx, (await params).id);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
