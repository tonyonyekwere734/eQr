import { NextResponse } from "next/server";
import { getContext } from "@/lib/auth";
import { buildRoster } from "@/modules/checkin/roster";

// The minimal guest list a gate phone keeps for offline use: hashes of QR credentials, never the credentials.
export async function GET(req: Request) {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });

  const eventId = new URL(req.url).searchParams.get("eventId");
  if (!eventId) return NextResponse.json({ error: "Missing event." }, { status: 400 });

  const roster = await buildRoster(ctx, eventId);
  if (!roster) return NextResponse.json({ error: "Event not found." }, { status: 404 });
  return NextResponse.json(roster, { headers: { "Cache-Control": "no-store" } });
}
