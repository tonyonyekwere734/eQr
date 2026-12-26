import { Prisma } from "../../generated/prisma/client";
import { db } from "@/lib/db";
import { issueTicket, reserveStock, rotateRetrievalToken } from "@/lib/ticket";

export type RegisterInput = {
  eventId: string;
  ticketTypeId: string;
  inviteCode?: string;
  name: string;
  email: string;
  phone?: string;
  consent: boolean;
};

type FailCode =
  | "NOT_AVAILABLE" | "CLOSED" | "PAID_UNAVAILABLE"
  | "INVITE_INACTIVE" | "INVITE_EXPIRED" | "INVITE_LIMIT"
  | "ALREADY" | "DECLINED" | "SOLD_OUT";
type Fail = { ok: false; code: FailCode; message: string; status: number };
export type RegisterResult =
  | { ok: true; status: "CONFIRMED"; token: string }
  | { ok: true; status: "PENDING_APPROVAL" }
  | Fail;

const fail = (code: FailCode, message: string, status = 400): Fail => ({ ok: false, code, message, status });

// Thrown inside the transaction to roll everything back and report a clean reason.
class Rejection extends Error {
  constructor(public result: Fail) {
    super(result.code);
  }
}
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

// Every rule that must hold under simultaneous requests is enforced inside one transaction:
//  - ticket stock and invitation limits are claimed with conditional UPDATEs (one winner)
//  - one registration per attendee per event is a database unique constraint
export async function registerForEvent(input: RegisterInput): Promise<RegisterResult> {
  const email = input.email.trim().toLowerCase();
  const phone = input.phone?.trim() || null;

  const event = await db.event.findFirst({
    where: { id: input.eventId, status: "PUBLISHED" },
    include: { ticketTypes: { where: { id: input.ticketTypeId } } },
  });
  const tt = event?.ticketTypes[0];
  if (!event || !tt) return fail("NOT_AVAILABLE", "This event is not available.", 404);

  const now = new Date();
  if (event.startsAt < now) return fail("CLOSED", "Registration for this event has closed.");
  if (tt.salesOpenAt && tt.salesOpenAt > now) return fail("CLOSED", "Sales for this ticket have not opened yet.");
  if (tt.salesCloseAt && tt.salesCloseAt < now) return fail("CLOSED", "Sales for this ticket have closed.");
  if (tt.salesState !== "OPEN") return fail("CLOSED", "This ticket is not available right now.");
  if (tt.priceMinor > 0) return fail("PAID_UNAVAILABLE", "Online payment is not available yet for this ticket.");

  const attempt = () =>
    db.$transaction(async (tx) => {
      // 1. Claim an invitation slot atomically (limit, expiry and pause are all checked in the UPDATE)
      let link: { id: string; forceApproval: boolean } | null = null;
      if (input.inviteCode) {
        const found = await tx.inviteLink.findFirst({ where: { code: input.inviteCode, eventId: event.id } });
        if (!found) throw new Rejection(fail("INVITE_INACTIVE", "This invite link is no longer active."));
        const claimed = await tx.$executeRaw`
          UPDATE "InviteLink" SET "usedCount" = "usedCount" + 1
          WHERE "id" = ${found.id} AND "active" = true
            AND ("expiresAt" IS NULL OR "expiresAt" > now())
            AND ("maxUses" IS NULL OR "usedCount" < "maxUses")`;
        if (claimed !== 1) {
          const fresh = await tx.inviteLink.findUnique({ where: { id: found.id } });
          if (!fresh?.active) throw new Rejection(fail("INVITE_INACTIVE", "This invite link is no longer active."));
          if (fresh.expiresAt && fresh.expiresAt <= new Date()) throw new Rejection(fail("INVITE_EXPIRED", "This invite link has expired."));
          throw new Rejection(fail("INVITE_LIMIT", "This invite link has reached its limit."));
        }
        link = { id: found.id, forceApproval: found.forceApproval };
      }
      const needsApproval = event.registrationMode === "APPROVAL" || tt.requiresApproval || !!link?.forceApproval;

      // 2. The attendee (found by email inside the organization)
      const existing = await tx.attendee.findFirst({ where: { organizationId: event.organizationId, email } });
      const clash = phone ? await tx.attendee.findFirst({ where: { organizationId: event.organizationId, phone } }) : null;
      const safePhone = clash && clash.id !== existing?.id ? null : phone;
      const consentData =
        input.consent && !existing?.marketingConsent
          ? { marketingConsent: true, consentAt: new Date(), consentSource: "registration form" }
          : {};
      const attendee = existing
        ? await tx.attendee.update({
            where: { id: existing.id },
            data: { name: input.name, ...(safePhone && !existing.phone ? { phone: safePhone } : {}), ...consentData },
          })
        : await tx.attendee.create({
            data: { organizationId: event.organizationId, name: input.name, email, phone: safePhone, ...consentData },
          });

      // 3. One registration per attendee per event
      const previous = await tx.registration.findUnique({
        where: { eventId_attendeeId: { eventId: event.id, attendeeId: attendee.id } },
      });
      if (previous?.status === "DECLINED") throw new Rejection(fail("DECLINED", "Your earlier request for this event was declined.", 409));
      if (previous && previous.status !== "CANCELLED") throw new Rejection(fail("ALREADY", "This email is already registered for this event.", 409));

      // 4. Claim stock atomically (approval requests claim it when they are approved)
      if (!needsApproval && !(await reserveStock(tx, tt.id, event.id))) {
        throw new Rejection(fail("SOLD_OUT", "Sorry, this ticket is sold out.", 409));
      }

      const data = {
        ticketTypeId: tt.id,
        inviteLinkId: link?.id ?? null,
        status: needsApproval ? ("PENDING_APPROVAL" as const) : ("CONFIRMED" as const),
        quantity: 1,
        decidedBy: null,
        decidedAt: null,
      };
      const reg = previous
        ? await tx.registration.update({ where: { id: previous.id }, data })
        : await tx.registration.create({ data: { eventId: event.id, attendeeId: attendee.id, ...data } });

      if (needsApproval) return { ok: true as const, status: "PENDING_APPROVAL" as const };
      await issueTicket(tx, { eventId: event.id, registrationId: reg.id, ticketTypeId: tt.id });
      // The attendee's link to their ticket page. Only its hash is stored.
      const token = await rotateRetrievalToken(tx, reg.id);
      return { ok: true as const, status: "CONFIRMED" as const, token };
    });

  try {
    try {
      return await attempt();
    } catch (e) {
      // Two identical first-time requests can collide on the unique constraints.
      // The loser is rolled back; running it again sees the winner's rows and answers correctly.
      if (isUnique(e)) return await attempt();
      throw e;
    }
  } catch (e) {
    if (e instanceof Rejection) return e.result;
    throw e;
  }
}

