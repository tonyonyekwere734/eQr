import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { createSession, currentDeviceHash, currentUserAgent } from "@/lib/session";
import { clientIp, limited } from "@/lib/ratelimit";
import { parseIdentifier } from "@/lib/identifier";
import { alertNewDevice, registerDevice, verifyLogin } from "@/modules/accounts/accounts";

const schema = z.object({
  identifier: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(200),
});

const bad = () => NextResponse.json({ error: "Email, phone or password is incorrect." }, { status: 401 });
const tooMany = () => NextResponse.json({ error: "Too many attempts. Wait a few minutes and try again." }, { status: 429 });

export async function POST(req: Request) {
  if (await limited("login-ip", clientIp(req), 10, 600)) return tooMany();
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return bad();
  const { identifier, password } = parsed.data;

  // Also limit per account, so one account cannot be hammered from many addresses
  const id = parseIdentifier(identifier);
  if (await limited("login-account", id?.value ?? identifier.toLowerCase(), 5, 600)) return tooMany();

  const user = await verifyLogin(identifier, password);
  if (!user) return bad();

  const memberships = await db.member.findMany({ where: { userId: user.id, status: "ACTIVE" }, orderBy: { createdAt: "asc" } });
  const deviceHash = await currentDeviceHash();
  const ua = await currentUserAgent();
  const isNewDevice = await registerDevice(user.id, deviceHash, ua);
  // One organization: use it. Several: the user chooses on the next screen. None: an attendee account.
  await createSession(user.id, memberships.length === 1 ? memberships[0].organizationId : null, deviceHash);
  if (isNewDevice) await alertNewDevice(user, ua);
  return NextResponse.json({ ok: true });
}
