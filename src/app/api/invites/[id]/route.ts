import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";

const schema = z.object({ active: z.boolean() });

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  if (ctx.role === "GATE_STAFF") return NextResponse.json({ error: "You do not have permission." }, { status: 403 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const link = await db.inviteLink.findFirst({ where: { id, event: { organizationId: ctx.organizationId } } });
  if (!link) return NextResponse.json({ error: "Link not found." }, { status: 404 });

  await db.inviteLink.update({ where: { id }, data: { active: parsed.data.active } });
  await db.auditLog.create({
    data: {
      organizationId: ctx.organizationId, actorId: ctx.userId,
      action: parsed.data.active ? "invite.resume" : "invite.pause", entityType: "InviteLink", entityId: id,
    },
  });
  return NextResponse.json({ ok: true });
}
