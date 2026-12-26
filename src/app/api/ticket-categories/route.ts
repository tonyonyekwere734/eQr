import { NextResponse } from "next/server";
import { z } from "zod";
import { getContext } from "@/lib/auth";
import { limited } from "@/lib/ratelimit";
import { suggestTicketCategory } from "@/modules/tickets/categories";

const schema = z.object({ name: z.string().max(80), description: z.string().max(200).optional() });

// Suggest a ticket type that is not on the list yet.
export async function POST(req: Request) {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  if (ctx.role === "GATE_STAFF") return NextResponse.json({ error: "You do not have permission." }, { status: 403 });
  if (await limited("ticket-category", ctx.organizationId, 10, 86400)) {
    return NextResponse.json({ error: "You have suggested a lot of ticket types today. Try again tomorrow." }, { status: 429 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Give the ticket type a name." }, { status: 400 });

  const result = await suggestTicketCategory(ctx, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ category: result.category, existing: result.existing });
}
