import { NextResponse } from "next/server";
import { z } from "zod";
import { getContext } from "@/lib/auth";
import { processScan } from "@/lib/scan";

const schema = z.object({
  eventId: z.string().min(1),
  deviceId: z.string().max(64).optional(),
  scans: z.array(z.object({
    clientScanId: z.string().min(8).max(64),
    kind: z.enum(["hash", "code"]),
    value: z.string().trim().min(1).max(100),
    scannedAt: z.string().datetime(),
  })).max(200),
});

// Receives scans made offline. Safe to send again: every item always gets a verdict,
// including REJECTED with a reason, and a repeated item returns its first answer.
// Request:  { eventId, deviceId?, scans: [{ clientScanId, kind, value, scannedAt }] }
// Response: { results: [ScanOutcome] }  (one per scan, ordered by scan time)
export async function POST(req: Request) {
  const ctx = await getContext();
  if (!ctx) return NextResponse.json({ error: "Please log in again." }, { status: 401 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  const { eventId, deviceId, scans } = parsed.data;

  const ordered = [...scans].sort((a, b) => a.scannedAt.localeCompare(b.scannedAt));
  const results = [];
  for (const s of ordered) {
    results.push(
      await processScan(ctx, { eventId, deviceId, kind: s.kind, value: s.value, clientScanId: s.clientScanId, scannedAt: new Date(s.scannedAt), offline: true }),
    );
  }
  return NextResponse.json({ results });
}
