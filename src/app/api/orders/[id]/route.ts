import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getAuth } from "@/lib/auth";

// Where an order stands. Only the signed-in buyer can ask.
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  const o = await db.order.findFirst({ where: { id: (await params).id, buyerUserId: auth.user.id } });
  if (!o) return NextResponse.json({ error: "Order not found." }, { status: 404 });
  return NextResponse.json({ id: o.id, status: o.status, totalMinor: o.totalMinor, currency: o.currency, expiresAt: o.expiresAt });
}
