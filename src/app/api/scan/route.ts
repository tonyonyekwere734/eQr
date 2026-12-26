import { NextResponse } from "next/server";
import { z } from "zod";
import { getContext } from "@/lib/auth";
import { processScan } from "@/lib/scan";

const schema = z.object({
  eventId: z.string().min(1),
  clientScanId: z.string().min(8).max(64),
  kind: z.enum(["hash", "code"]),
  value: z.string().trim().min(1).max(100),
  deviceId: z.string().max(64).optional(),
});

// Request:  { eventId, clientScanId, kind: "hash" | "code", value, deviceId? }
// Response: { clientScanId, result: VALID | DUPLICATE | INVALID | WRONG_EVENT | REJECTED, reason?, name?, type?, code?, checkedInAt?, timeAdjusted? }
// Errors:   400 invalid request, 401 not logged in or no organization chosen
export async function POST(req: Request) {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid scan." }, { status: 400 });

  const out = await processScan(ctx, { ...parsed.data, scannedAt: new Date(), offline: false });
  return NextResponse.json(out);
}
