import { NextResponse } from "next/server";
import { z } from "zod";
import { updateTicketType } from "@/modules/events/eventEdit";
import { eventFail, eventsAuth } from "@/modules/events/http";

const schema = z.object({
  priceMinor: z.number().int().min(0).max(1_000_000_000).optional(),
  quantity: z.number().int().min(1).max(1_000_000).optional(),
  salesState: z.enum(["OPEN", "PAUSED", "CLOSED"]).optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; typeId: string }> }) {
  const { id, typeId } = await params;
  const a = await eventsAuth("tickets.manage", id);
  if ("error" in a) return a.error;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the ticket details." }, { status: 400 });
  try {
    await updateTicketType(a.ctx, id, typeId, parsed.data, new URL(req.url).origin);
    return NextResponse.json({ ok: true });
  } catch (e) { return eventFail(e); }
}
