import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAuth } from "@/lib/auth";

const schema = z.object({ organizationId: z.string().min(1) });

// Choose which organization this session acts for.
export async function POST(req: Request) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Please log in again." }, { status: 401 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

  // Only organizations the user actively belongs to can be chosen
  const member = auth.memberships.find((m) => m.organizationId === parsed.data.organizationId);
  if (!member) return NextResponse.json({ error: "You do not have access to that organization." }, { status: 403 });

  await db.session.update({ where: { id: auth.session.id }, data: { activeOrganizationId: member.organizationId } });
  return NextResponse.json({ ok: true });
}
