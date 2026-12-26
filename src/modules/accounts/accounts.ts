import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { Prisma } from "../../generated/prisma/client";
import { db } from "@/lib/db";
import { passwordProblems, PASSWORD_HELP } from "@/lib/password";
import { normalizeEmail, normalizePhone, parseIdentifier } from "@/lib/identifier";
import { INACTIVITY_MS } from "@/lib/sessionPolicy";
import { sendMail } from "@/lib/mail";
import { newDeviceMail, passwordChangedMail } from "@/lib/accountMail";
import { uaLabel } from "@/lib/uaLabel";

export type AccountErrorCode = "EMAIL_TAKEN" | "PHONE_TAKEN" | "WEAK_PASSWORD" | "INVALID" | "WRONG_PASSWORD" | "NEEDS_CONTACT";

export class AccountError extends Error {
  constructor(public code: AccountErrorCode, message: string, public status = 400) {
    super(message);
  }
}

const BCRYPT_COST = 12;
// Compared when the account is unknown, so response time does not reveal which emails or numbers exist
const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), BCRYPT_COST);

function checkPassword(pw: string) {
  if (passwordProblems(pw).length) throw new AccountError("WEAK_PASSWORD", PASSWORD_HELP);
}

function uniqueTarget(e: unknown): "email" | "phone" | null {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") return null;
  const t = String((e.meta as { target?: unknown } | undefined)?.target ?? "");
  return t.includes("phone") ? "phone" : "email";
}

const taken = (which: "email" | "phone") =>
  which === "phone"
    ? new AccountError("PHONE_TAKEN", "An account with this phone number already exists.", 409)
    : new AccountError("EMAIL_TAKEN", "An account with this email already exists.", 409);

export type NewAccount = {
  name: string;
  email?: string | null;
  phone?: string | null;
  password: string;
  organizationName?: string | null;
};

// One identity. It is an attendee account by default; giving an organization name also makes the person
// the primary owner of a new organization. No second account is ever needed to host events.
export async function createAccount(input: NewAccount) {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 80) throw new AccountError("INVALID", "Enter your name.");
  const email = input.email?.trim() ? normalizeEmail(input.email) : null;
  const phone = input.phone?.trim() ? normalizePhone(input.phone) : null;
  if (input.email?.trim() && !email) throw new AccountError("INVALID", "Enter a valid email address.");
  if (input.phone?.trim() && !phone) throw new AccountError("INVALID", "Enter a valid phone number, for example 0803 123 4567.");
  if (!email && !phone) throw new AccountError("NEEDS_CONTACT", "Add an email address or a phone number.");
  checkPassword(input.password);
  const orgName = input.organizationName?.trim() || null;
  if (orgName && (orgName.length < 2 || orgName.length > 80)) throw new AccountError("INVALID", "Give the organization a name.");

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  try {
    return await db.$transaction(async (tx) => {
      const user = await tx.user.create({ data: { name, email, phone, passwordHash } });
      let organization: { id: string; name: string } | null = null;
      if (orgName) {
        const o = await tx.organization.create({ data: { name: orgName } });
        await tx.member.create({ data: { userId: user.id, organizationId: o.id, role: "OWNER", isPrimary: true } });
        await tx.auditLog.create({
          data: { organizationId: o.id, actorId: user.id, action: "organization.create", entityType: "Organization", entityId: o.id },
        });
        organization = { id: o.id, name: o.name };
      }
      return { user, organization };
    });
  } catch (e) {
    const which = uniqueTarget(e);
    if (which) throw taken(which);
    throw e;
  }
}

// Sign in with an email address or a phone number. Returns null for any failure, without saying which part was wrong.
export async function verifyLogin(identifier: string, password: string) {
  const id = parseIdentifier(identifier);
  const user = id
    ? await db.user.findUnique({ where: id.kind === "email" ? { email: id.value } : { phone: id.value } })
    : null;
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  return user && ok ? user : null;
}

// Records that this person has used this device. Returns true the first time, which triggers the new-device email.
export async function registerDevice(userId: string, deviceHash: string, userAgent: string | null): Promise<boolean> {
  const label = uaLabel(userAgent);
  const known = await db.knownDevice.findUnique({ where: { userId_deviceHash: { userId, deviceHash } } });
  if (known) {
    await db.knownDevice.update({ where: { id: known.id }, data: { lastSeenAt: new Date(), label } });
    return false;
  }
  try {
    await db.knownDevice.create({ data: { userId, deviceHash, label } });
    return true;
  } catch (e) {
    if (uniqueTarget(e) !== null || (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) return false; // a parallel login just recorded it
    throw e;
  }
}

export async function alertNewDevice(user: { email: string | null; name: string }, userAgent: string | null) {
  if (user.email) await sendMail(newDeviceMail(user.email, user.name, uaLabel(userAgent), new Date()));
}

export async function changePassword(
  userId: string,
  currentPassword: string,
  newPassword: string,
  opts: { revokeOthers?: boolean; currentSessionId?: string } = {},
) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw new AccountError("WRONG_PASSWORD", "Your current password is incorrect.", 403);
  }
  checkPassword(newPassword);
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  const now = new Date();
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, passwordChangedAt: now } });
    if (opts.revokeOthers) {
      await tx.session.updateMany({
        where: { userId, revokedAt: null, ...(opts.currentSessionId ? { id: { not: opts.currentSessionId } } : {}) },
        data: { revokedAt: now },
      });
    }
  });
  if (user.email) await sendMail(passwordChangedMail(user.email, user.name, now));
}

// Email and phone can be changed at launch without a one-time code (that is a later enhancement).
// Re-entering the password is an implementation safeguard so a stolen session cannot take over the contact details.
export async function changeContact(userId: string, password: string, next: { email?: string | null; phone?: string | null }) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await bcrypt.compare(password, user.passwordHash))) throw new AccountError("WRONG_PASSWORD", "Your password is incorrect.", 403);

  let email = user.email;
  let phone = user.phone;
  if (next.email !== undefined) {
    email = next.email?.trim() ? normalizeEmail(next.email) : null;
    if (next.email?.trim() && !email) throw new AccountError("INVALID", "Enter a valid email address.");
  }
  if (next.phone !== undefined) {
    phone = next.phone?.trim() ? normalizePhone(next.phone) : null;
    if (next.phone?.trim() && !phone) throw new AccountError("INVALID", "Enter a valid phone number.");
  }
  if (!email && !phone) throw new AccountError("NEEDS_CONTACT", "Keep at least an email address or a phone number.");
  try {
    return await db.user.update({ where: { id: userId }, data: { email, phone } });
  } catch (e) {
    const which = uniqueTarget(e);
    if (which) throw taken(which);
    throw e;
  }
}

// ---------- Sessions ----------

export async function listActiveSessions(userId: string, currentSessionId: string, now = new Date()) {
  const rows = await db.session.findMany({
    where: { userId, revokedAt: null, lastSeenAt: { gt: new Date(now.getTime() - INACTIVITY_MS) } },
    orderBy: { lastSeenAt: "desc" },
  });
  return rows.map((s) => ({
    id: s.id,
    device: uaLabel(s.userAgent),
    signedInAt: s.createdAt,
    lastActiveAt: s.lastSeenAt,
    current: s.id === currentSessionId,
  }));
}

// A person can only ever revoke their own sessions
export async function revokeSession(userId: string, sessionId: string): Promise<boolean> {
  const r = await db.session.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
  return r.count > 0;
}

export async function revokeOtherSessions(userId: string, currentSessionId: string): Promise<number> {
  const r = await db.session.updateMany({
    where: { userId, revokedAt: null, id: { not: currentSessionId } },
    data: { revokedAt: new Date() },
  });
  return r.count;
}

