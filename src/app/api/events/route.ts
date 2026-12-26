import { NextResponse } from "next/server";
import { z } from "zod";
import { getContext } from "@/lib/auth";
import { isAllowedCoverUrl } from "@/lib/cover";
import { isValidTimeZone, zonedLocalToUtc } from "@/lib/zone";
import { createEvent } from "@/modules/events/createEvent";

const local = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const schema = z.object({
  categoryId: z.string().min(1),
  format: z.enum(["SINGLE", "TOUR", "MULTI_DAY", "RECURRING"]),
  seriesId: z.string().min(1).optional(),
  seriesName: z.string().trim().min(2).max(80).optional(),
  name: z.string().trim().min(2).max(100),
  city: z.string().trim().min(2).max(60),
  venue: z.string().trim().min(2).max(100),
  startsAt: z.string().regex(local),
  doorsAt: z.string().regex(local).optional(),
  timezone: z.string().max(60).refine(isValidTimeZone, "Pick a valid time zone."),
  coverImageUrl: z.string().max(500).refine(isAllowedCoverUrl, "Invalid cover image.").optional(),
  capacity: z.number().int().min(1).max(1_000_000),
  registrationMode: z.enum(["OPEN", "APPROVAL"]),
  tickets: z.array(z.object({
    categoryId: z.string().min(1),
    description: z.string().trim().max(140).optional(),
    priceMinor: z.number().int().min(0).max(1_000_000_000),
    quantity: z.number().int().min(1).max(1_000_000),
  })).min(1).max(10),
});

export async function POST(req: Request) {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  if (ctx.role === "GATE_STAFF") return NextResponse.json({ error: "You do not have permission to create events." }, { status: 403 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the event details and try again." }, { status: 400 });
  const d = parsed.data;

  // Typed times are wall-clock times in the event's own zone
  const startsAt = zonedLocalToUtc(d.startsAt, d.timezone);
  const doorsAt = d.doorsAt ? zonedLocalToUtc(d.doorsAt, d.timezone) : null;
  if (!startsAt || (d.doorsAt && !doorsAt)) return NextResponse.json({ error: "That date is not valid." }, { status: 400 });

  const result = await createEvent(ctx, { ...d, startsAt, doorsAt });
  if (!result.ok) return NextResponse.json({ error: result.message, code: result.code }, { status: result.status });
  return NextResponse.json({ id: result.id });
}
