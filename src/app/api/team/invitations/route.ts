import { NextResponse } from "next/server";
import { z } from "zod";
import { limited } from "@/lib/ratelimit";
import { createInvitation } from "@/modules/team/team";
import { fail, teamCtx, unauthorized } from "@/modules/team/http";

const schema = z.object({
  role: z.enum(["OWNER", "MANAGER", "GATE_STAFF"]),
  email: z.string().max(254).nullable().optional(),
  grants: z.array(z.object({ permission: z.string(), eventId: z.string().nullable().optional() })).max(40).optional(),
  expiresInDays: z.number().int().min(1).max(30).optional(),
});

export async function POST(req: Request) {
  const ctx = await teamCtx();
  if (!ctx) return unauthorized();
  if (await limited("team-invite", ctx.organizationId, 30, 3600)) {
    return NextResponse.json({ error: "Too many invitations. Try again later." }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the invitation details." }, { status: 400 });
  try {
    return NextResponse.json(await createInvitation(ctx, parsed.data, new URL(req.url).origin));
  } catch (e) { return fail(e); }
}
