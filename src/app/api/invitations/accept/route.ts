import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAuth } from "@/lib/auth";
import { limited } from "@/lib/ratelimit";
import { acceptInvitation } from "@/modules/team/team";
import { fail, unauthorized } from "@/modules/team/http";

export async function POST(req: Request) {
  const auth = await getAuth();
  if (!auth) return unauthorized();
  if (await limited("invite-accept", auth.user.id, 10, 600)) {
    return NextResponse.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });
  }
  const parsed = z.object({ token: z.string().min(20).max(200) }).safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "This invitation is no longer valid." }, { status: 410 });
  try {
    const { organizationId } = await acceptInvitation(auth.user.id, parsed.data.token);
    await db.session.update({ where: { id: auth.session.id }, data: { activeOrganizationId: organizationId } });
    return NextResponse.json({ ok: true });
  } catch (e) { return fail(e); }
}
