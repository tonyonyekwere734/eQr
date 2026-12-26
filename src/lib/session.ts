import { createHash, randomBytes } from "crypto";
import { cookies, headers } from "next/headers";
import { db } from "@/lib/db";
import { nextExpiry, sessionState, shouldTouch } from "@/lib/sessionPolicy";

const COOKIE = "session";
const DEVICE_COOKIE = "did";
// The cookie lives long; the real rule is enforced on the server: 7 days without activity ends the session.
const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 400;

export const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");

const cookieOptions = () => ({
  httpOnly: true,
  // Set COOKIE_SECURE=true when served over HTTPS
  secure: process.env.COOKIE_SECURE ? process.env.COOKIE_SECURE === "true" : process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge: COOKIE_MAX_AGE_SECONDS,
});

// Cookie = random token. Database = only its hash, so a database leak cannot be used to log in.
export async function createSession(userId: string, activeOrganizationId: string | null, deviceHash: string | null = null) {
  const token = randomBytes(32).toString("base64url");
  const h = await headers();
  await db.session.create({
    data: {
      userId,
      tokenHash: sha256(token),
      activeOrganizationId,
      expiresAt: nextExpiry(),
      userAgent: h.get("user-agent")?.slice(0, 200) ?? null,
      deviceHash,
    },
  });
  (await cookies()).set(COOKIE, token, cookieOptions());
}

export async function getSessionRecord() {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const s = await db.session.findUnique({ where: { tokenHash: sha256(token) } });
  if (!s) return null;
  const now = new Date();
  const state = sessionState(s, now);
  if (state === "revoked") return null;
  if (state === "inactive") {
    // Seven days without activity: the session ends for good
    await db.session.updateMany({ where: { id: s.id, revokedAt: null }, data: { revokedAt: now } });
    return null;
  }
  if (shouldTouch(s.lastSeenAt, now)) {
    return db.session.update({ where: { id: s.id }, data: { lastSeenAt: now, expiresAt: nextExpiry(now) } });
  }
  return s;
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) {
    await db.session.updateMany({ where: { tokenHash: sha256(token), revokedAt: null }, data: { revokedAt: new Date() } });
  }
  jar.delete(COOKIE);
}

// A random id kept in a long-lived cookie marks "this browser". Only its hash is stored.
// Call from a route handler: it may need to set the cookie.
export async function currentDeviceHash(): Promise<string> {
  const jar = await cookies();
  let id = jar.get(DEVICE_COOKIE)?.value;
  if (!id || id.length < 20) {
    id = randomBytes(24).toString("base64url");
    jar.set(DEVICE_COOKIE, id, cookieOptions());
  }
  return sha256(id);
}

export async function currentUserAgent() {
  return (await headers()).get("user-agent")?.slice(0, 200) ?? null;
}
