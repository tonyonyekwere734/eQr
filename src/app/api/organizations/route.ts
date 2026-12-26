import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { getAuth } from "@/lib/auth";
import { limited } from "@/lib/ratelimit";

const schema = z.object({ name: z.string().trim().min(2).max(80) });

// Create another organization for the logged-in user and switch to it.
export async function POST(req: Request) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Please log in again." }, { status: 401 });
  if (await limited("org-create", auth.user.id, 10, 3600)) {
    return NextResponse.json({ error: "Too many new organizations. Try again later." }, { status: 429 });
  }

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Give the organization a name." }, { status: 400 });

  const org = await db.$transaction(async (tx) => {
    const o = await tx.organization.create({ data: { name: parsed.data.name } });
    await tx.member.create({ data: { userId: auth.user.id, organizationId: o.id, role: "OWNER", isPrimary: true } });
    await tx.auditLog.create({
      data: { organizationId: o.id, actorId: auth.user.id, action: "organization.create", entityType: "Organization", entityId: o.id },
    });
    await tx.session.update({ where: { id: auth.session.id }, data: { activeOrganizationId: o.id } });
    return o;
  });
  return NextResponse.json({ id: org.id });
}
