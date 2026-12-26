import { NextResponse } from "next/server";
import { z } from "zod";
import { createSession, currentDeviceHash, currentUserAgent } from "@/lib/session";
import { clientIp, limited } from "@/lib/ratelimit";
import { AccountError, createAccount, registerDevice } from "@/modules/accounts/accounts";

// Creates one identity. Without an organization name it is an attendee account; with one, the same account
// also becomes the primary owner of a new organization.
const schema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().max(254).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
  password: z.string().max(200),
  organizationName: z.string().trim().max(80).optional().nullable(),
});

export async function POST(req: Request) {
  if (await limited("signup-ip", clientIp(req), 5, 3600)) {
    return NextResponse.json({ error: "Too many sign-ups from this connection. Try again later." }, { status: 429 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check your details and try again." }, { status: 400 });

  try {
    const { user, organization } = await createAccount(parsed.data);
    // Signing up on this device is not a "new device" event, so no alert is sent
    const deviceHash = await currentDeviceHash();
    await registerDevice(user.id, deviceHash, await currentUserAgent());
    await createSession(user.id, organization?.id ?? null, deviceHash);
    return NextResponse.json({ ok: true, organizer: Boolean(organization) });
  } catch (e) {
    if (e instanceof AccountError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
