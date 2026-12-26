import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getContext } from "@/lib/auth";
import { rotateRetrievalToken } from "@/lib/ticket";

// Creates a fresh ticket-page link for a confirmed guest, so an organizer can send it (for example by WhatsApp)
// until email delivery exists. Any older link for that registration stops working.
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  if (ctx.role === "GATE_STAFF") return NextResponse.json({ error: "You do not have permission." }, { status: 403 });

  const reg = await db.registration.findFirst({
    where: { id, status: "CONFIRMED", event: { organizationId: ctx.organizationId }, tickets: { some: {} } },
    select: { id: true },
  });
  if (!reg) return NextResponse.json({ error: "Registration not found." }, { status: 404 });

  const token = await rotateRetrievalToken(db, reg.id);
  await db.auditLog.create({
    data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "ticket.link.reissue", entityType: "Registration", entityId: reg.id },
  });
  return NextResponse.json({ path: `/t/${token}` });
}
