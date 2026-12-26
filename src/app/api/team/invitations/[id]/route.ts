import { NextResponse } from "next/server";
import { revokeInvitation } from "@/modules/team/team";
import { fail, teamCtx, unauthorized } from "@/modules/team/http";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  try {
    await revokeInvitation(ctx, (await params).id);
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
