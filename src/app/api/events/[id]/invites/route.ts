import { randomBytes } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";

const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const schema = z.object({
  label: z.string().trim().min(2).max(60),
  maxUses: z.number().int().min(1).max(1_000_000).optional(),
  expiresAt: z.string().regex(local).optional(),
  forceApproval: z.boolean(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  if (ctx.role === "GATE_STAFF") return NextResponse.json({ error: "You do not have permission." }, { status: 403 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Give the link a name." }, { status: 400 });

  const event = await db.event.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!event) return NextResponse.json({ error: "Event not found." }, { status: 404 });

  const expiresAt = parsed.data.expiresAt ? new Date(`${parsed.data.expiresAt}:00+01:00`) : null;
  if (expiresAt && Number.isNaN(expiresAt.getTime())) return NextResponse.json({ error: "That expiry date is not valid." }, { status: 400 });

  const link = await db.inviteLink.create({
    data: {
      eventId: id,
      label: parsed.data.label,
      code: randomBytes(6).toString("base64url"),
      maxUses: parsed.data.maxUses ?? null,
      expiresAt,
      forceApproval: parsed.data.forceApproval,
    },
  });
  await db.auditLog.create({
    data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "invite.create", entityType: "InviteLink", entityId: link.id },
  });
  return NextResponse.json({ id: link.id, code: link.code });
}
