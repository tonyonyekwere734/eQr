import { NextResponse } from "next/server";
import { getContext } from "@/lib/auth";
import { listScannableEvents } from "@/modules/checkin/roster";

// Published events that can be scanned right now, for the scanner's event picker.
export async function GET() {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  const events = await listScannableEvents(ctx);
  return NextResponse.json({ userId: ctx.userId, events }, { headers: { "Cache-Control": "no-store" } });
}
