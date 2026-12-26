import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuth } from "@/lib/auth";
import { clientIp, limited } from "@/lib/ratelimit";
import { OrderError, reserveOrder } from "@/modules/orders/orders";

const person = z.object({ name: z.string().max(80), email: z.string().max(254), phone: z.string().max(30).nullable().optional() });
const schema = z.object({
  eventId: z.string().min(1),
  buyer: person.extend({ consent: z.boolean().optional() }),
  // One entry per ticket: which ticket, and who it is for. The buyer lists each person's own email.
  lines: z.array(z.object({ ticketTypeId: z.string().min(1), recipient: person })).min(1).max(100),
});

// Starts an order: reserves the tickets for exactly five minutes. Free orders are completed straight away.
// Paid orders need a signed-in attendee account.
export async function POST(req: Request) {
  if (await limited("order-ip", clientIp(req), 20, 600)) {
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the order details." }, { status: 400 });
  const auth = await getAuth();
  try {
    const r = await reserveOrder({ ...parsed.data, buyer: { ...parsed.data.buyer, userId: auth?.user.id ?? null } }, new URL(req.url).origin);
    return NextResponse.json(r);
  } catch (e) {
    if (e instanceof OrderError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    throw e;
  }
}
