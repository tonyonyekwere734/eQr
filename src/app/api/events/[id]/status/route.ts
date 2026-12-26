import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";

const schema = z.object({ status: z.enum(["PUBLISHED", "DRAFT"]) });

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  if (ctx.role === "GATE_STAFF") return NextResponse.json({ error: "You do not have permission." }, { status: 403 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  const event = await db.event.findFirst({
    where: { id, organizationId: ctx.organizationId },
    include: { _count: { select: { ticketTypes: true } } },
  });
  if (!event) return NextResponse.json({ error: "Event not found." }, { status: 404 });
  if (event.status === "CANCELLED" || event.status === "COMPLETED") {
    return NextResponse.json({ error: "This event can no longer be changed." }, { status: 409 });
  }
  if (parsed.data.status === "PUBLISHED" && event._count.ticketTypes === 0) {
    return NextResponse.json({ error: "Add at least one ticket type before publishing." }, { status: 400 });
  }

  await db.$transaction([
    db.event.update({ where: { id }, data: { status: parsed.data.status } }),
    db.auditLog.create({
      data: {
        organizationId: ctx.organizationId, actorId: ctx.userId,
        action: parsed.data.status === "PUBLISHED" ? "event.publish" : "event.unpublish",
        entityType: "Event", entityId: id,
      },
    }),
  ]);
  return NextResponse.json({ ok: true });
}
