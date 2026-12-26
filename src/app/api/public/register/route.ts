import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, limited } from "@/lib/ratelimit";
import { registerForEvent } from "@/modules/registrations/register";

const schema = z.object({
  eventId: z.string().min(1),
  ticketTypeId: z.string().min(1),
  inviteCode: z.string().max(40).optional(),
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  phone: z.string().trim().max(20).regex(/^[+0-9 ()-]{7,20}$/).optional().or(z.literal("")),
  consent: z.boolean(),
});

export async function POST(req: Request) {
  if (await limited("register-ip", clientIp(req), 10, 600)) {
    return NextResponse.json({ error: "Too many attempts. Please wait a few minutes and try again." }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check your name and email and try again." }, { status: 400 });

  const result = await registerForEvent(parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.message, code: result.code }, { status: result.status });
  return NextResponse.json(result.status === "CONFIRMED" ? { status: "CONFIRMED", token: result.token } : { status: "PENDING_APPROVAL" });
}
