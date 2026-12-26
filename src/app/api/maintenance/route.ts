import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { runMaintenance } from "@/modules/orders/maintenance";

// Run this every five minutes from any scheduler (Vercel Cron, a GitHub Action, Windows Task Scheduler).
// It is closed unless CRON_SECRET is set, and only a caller that presents it can use it.
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 24) return NextResponse.json({ error: "Maintenance is not configured." }, { status: 503 });
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  return NextResponse.json(await runMaintenance());
}
