import { NextResponse } from "next/server";
import { z } from "zod";
import { addTicketType } from "@/modules/events/eventEdit";
import { eventFail, eventsAuth } from "@/modules/events/http";

const schema = z.object({
  categoryId: z.string().min(1),
  description: z.string().max(500).nullable().optional(),
  priceMinor: z.number().int().min(0).max(1_000_000_000),
  quantity: z.number().int().min(1).max(1_000_000),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const a = await eventsAuth("tickets.manage", id);
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the ticket details." }, { status: 400 });
  try {
    return NextResponse.json({ ok: true, ...(await addTicketType(a.ctx, id, parsed.data, new URL(req.url).origin)) });
  } catch (e) { return eventFail(e); }
}
