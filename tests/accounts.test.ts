import assert from "node:assert/strict";
import { beforeEach, describe, it } from "vitest";
import { db } from "@/lib/db";
import { outbox } from "@/lib/mail";
import {
  AccountError, alertNewDevice, changeContact, changePassword, createAccount, listActiveSessions,
  registerDevice, revokeOtherSessions, revokeSession, verifyLogin,
} from "@/modules/accounts/accounts";
import { resetDb } from "./helpers";

const PW = "Lagos#2027";
const make = (o: Partial<Parameters<typeof createAccount>[0]> = {}) =>
  createAccount({ name: "Ada Obi", email: "ada@example.com", password: PW, ...o });
const code = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { return e instanceof AccountError ? e.code : "other"; }
  return "none";
};
const session = (userId: string, o: { lastSeenAt?: Date; revokedAt?: Date | null; userAgent?: string } = {}) =>
  db.session.create({
    data: { userId, tokenHash: Math.random().toString(36).slice(2) + Date.now(), expiresAt: new Date(Date.now() + 86_400_000), ...o },
  });

beforeEach(async () => {
  await resetDb();
  outbox.length = 0;
});

describe("creating an account", () => {
  it("makes an attendee account with no organization by default", async () => {
    const { user, organization } = await make();
    assert.equal(organization, null);
    assert.equal(await db.member.count({ where: { userId: user.id } }), 0);
  });

  it("with an organization name, the same identity becomes the primary owner", async () => {
    const { user, organization } = await make({ organizationName: "Grace Camp" });
    const m = await db.member.findFirstOrThrow({ where: { userId: user.id, organizationId: organization!.id } });
    assert.equal(m.role, "OWNER");
    assert.equal(m.isPrimary, true);
    assert.equal(await db.auditLog.count({ where: { action: "organization.create" } }), 1);
  });

  it("accepts a phone number alone and stores it in one form", async () => {
    const { user } = await make({ email: null, phone: "0803 123 4567" });
    assert.equal(user.email, null);
    assert.equal(user.phone, "+2348031234567");
  });

  it("needs an email address or a phone number", async () => {
    assert.equal(await code(make({ email: null, phone: null })), "NEEDS_CONTACT");
  });

  it("applies the password rule", async () => {
    for (const pw of ["Ab1!", "lagos#2027", "LAGOS#2027", "Lagos#Event", "Lagos2027x"]) {
      assert.equal(await code(make({ password: pw })), "WEAK_PASSWORD", pw);
    }
  });

  it("refuses a second account with the same email or the same phone in any format", async () => {
    await make({ phone: "08031234567" });
    assert.equal(await code(make({ email: "ADA@example.com", phone: null })), "EMAIL_TAKEN");
    assert.equal(await code(make({ email: "other@example.com", phone: "+234 803 123 4567" })), "PHONE_TAKEN");
  });
});

describe("signing in", () => {
  it("works with the email or the phone, in any format", async () => {
    const { user } = await make({ phone: "08031234567" });
    assert.equal((await verifyLogin("Ada@Example.com", PW))?.id, user.id);
    assert.equal((await verifyLogin("+234 803 123 4567", PW))?.id, user.id);
  });
  it("fails the same way for a wrong password and an unknown account", async () => {
    await make();
    assert.equal(await verifyLogin("ada@example.com", "Wrong#2027"), null);
    assert.equal(await verifyLogin("nobody@example.com", PW), null);
    assert.equal(await verifyLogin("not an identifier", PW), null);
  });
});

describe("new devices", () => {
  it("reports a device as new only the first time, and the alert email goes out", async () => {
    const { user } = await make();
    assert.equal(await registerDevice(user.id, "hash-1", "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36"), true);
    assert.equal(await registerDevice(user.id, "hash-1", null), false);
    assert.equal(await registerDevice(user.id, "hash-2", null), true);
    await alertNewDevice(user, "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36");
    assert.equal(outbox.length, 1);
    assert.equal(outbox[0].to, "ada@example.com");
    assert.match(outbox[0].text, /Chrome on Windows/);
  });
  it("sends nothing to a phone-only account (no email to send to)", async () => {
    const { user } = await make({ email: null, phone: "08031234567" });
    await alertNewDevice(user, null);
    assert.equal(outbox.length, 0);
  });
});

describe("changing the password", () => {
  it("needs the current password", async () => {
    const { user } = await make();
    assert.equal(await code(changePassword(user.id, "Wrong#2027", "Newer#2028")), "WRONG_PASSWORD");
  });
  it("applies the password rule to the new one", async () => {
    const { user } = await make();
    assert.equal(await code(changePassword(user.id, PW, "weak")), "WEAK_PASSWORD");
  });
  it("changes it, emails an alert, and the old password stops working", async () => {
    const { user } = await make();
    await changePassword(user.id, PW, "Newer#2028");
    assert.equal(await verifyLogin("ada@example.com", PW), null);
    assert.ok(await verifyLogin("ada@example.com", "Newer#2028"));
    assert.equal(outbox.length, 1);
    assert.match(outbox[0].subject, /password/i);
  });
  it("signs out other devices only when asked", async () => {
    const { user } = await make();
    const mine = await session(user.id);
    const other = await session(user.id);
    await changePassword(user.id, PW, "Newer#2028", { currentSessionId: mine.id });
    assert.equal((await db.session.findUniqueOrThrow({ where: { id: other.id } })).revokedAt, null);
    await changePassword(user.id, "Newer#2028", "Newest#2029", { revokeOthers: true, currentSessionId: mine.id });
    assert.ok((await db.session.findUniqueOrThrow({ where: { id: other.id } })).revokedAt);
    assert.equal((await db.session.findUniqueOrThrow({ where: { id: mine.id } })).revokedAt, null);
  });
});

describe("changing email and phone", () => {
  it("needs the password", async () => {
    const { user } = await make();
    assert.equal(await code(changeContact(user.id, "Wrong#2027", { phone: "08031234567" })), "WRONG_PASSWORD");
  });
  it("adds a phone and normalizes it", async () => {
    const { user } = await make();
    const u = await changeContact(user.id, PW, { phone: "0803 123 4567" });
    assert.equal(u.phone, "+2348031234567");
    assert.equal(u.email, "ada@example.com");
  });
  it("cannot remove the last way to sign in", async () => {
    const { user } = await make();
    assert.equal(await code(changeContact(user.id, PW, { email: null })), "NEEDS_CONTACT");
  });
  it("cannot take an email or phone that belongs to someone else", async () => {
    await make({ email: "bola@example.com", phone: "08039999999" });
    const { user } = await make({ email: "ada@example.com" });
    assert.equal(await code(changeContact(user.id, PW, { email: "bola@example.com" })), "EMAIL_TAKEN");
    assert.equal(await code(changeContact(user.id, PW, { phone: "08039999999" })), "PHONE_TAKEN");
  });
});

describe("sessions", () => {
  const DAY = 86_400_000;
  it("lists only sessions that are still active, newest activity first", async () => {
    const { user } = await make();
    const current = await session(user.id, { userAgent: "Mozilla/5.0 (Windows NT 10.0) Chrome/120.0 Safari/537.36" });
    await session(user.id, { revokedAt: new Date() });
    await session(user.id, { lastSeenAt: new Date(Date.now() - 8 * DAY) });
    const list = await listActiveSessions(user.id, current.id);
    assert.equal(list.length, 1);
    assert.equal(list[0].current, true);
    assert.equal(list[0].device, "Chrome on Windows");
  });
  it("a person can only revoke their own sessions", async () => {
    const a = await make();
    const b = await make({ email: "bola@example.com" });
    const theirs = await session(b.user.id);
    assert.equal(await revokeSession(a.user.id, theirs.id), false);
    assert.equal((await db.session.findUniqueOrThrow({ where: { id: theirs.id } })).revokedAt, null);
    assert.equal(await revokeSession(b.user.id, theirs.id), true);
  });
  it("signing out everywhere else keeps this device", async () => {
    const { user } = await make();
    const mine = await session(user.id);
    await session(user.id);
    await session(user.id);
    assert.equal(await revokeOtherSessions(user.id, mine.id), 2);
    assert.equal((await listActiveSessions(user.id, mine.id)).length, 1);
  });
});
