import { db } from "@/lib/db";
import { issueTicket, reserveStock } from "@/lib/ticket";

type Ctx = { organizationId: string; memberId: string; userId: string };
export type DecisionResult =
  | { ok: true }
  | { ok: false; code: "NOT_FOUND" | "DECIDED" | "SOLD_OUT"; message: string; status: number };

class Rejection extends Error {
  constructor(public code: "DECIDED" | "SOLD_OUT") {
    super(code);
  }
}

export async function decideRegistration(ctx: Ctx, id: string, decision: "APPROVE" | "DECLINE"): Promise<DecisionResult> {
  const reg = await db.registration.findFirst({
    where: { id, event: { organizationId: ctx.organizationId } },
    include: { ticketType: true },
  });
  if (!reg) return { ok: false, code: "NOT_FOUND", message: "Registration not found.", status: 404 };

  const approve = decision === "APPROVE";
  const free = reg.ticketType.priceMinor === 0;

  try {
    await db.$transaction(async (tx) => {
      // Claim the decision first: if two people click at once, only one wins
      const claimed = await tx.registration.updateMany({
        where: { id, status: "PENDING_APPROVAL" },
        data: {
          // An approved paid request is APPROVED: the guest may now start checkout (the reservation begins then)
          status: !approve ? "DECLINED" : free ? "CONFIRMED" : "APPROVED",
          decidedBy: ctx.memberId,
          decidedAt: new Date(),
        },
      });
      if (claimed.count !== 1) throw new Rejection("DECIDED");

      if (approve && free) {
        if (!(await reserveStock(tx, reg.ticketTypeId, reg.eventId))) throw new Rejection("SOLD_OUT");
        await issueTicket(tx, { eventId: reg.eventId, registrationId: reg.id, ticketTypeId: reg.ticketTypeId });
      }
      // A declined request gives its invitation slot back
      if (!approve && reg.inviteLinkId) {
        await tx.$executeRaw`UPDATE "InviteLink" SET "usedCount" = GREATEST("usedCount" - 1, 0) WHERE "id" = ${reg.inviteLinkId}`;
      }
      await tx.auditLog.create({
        data: {
          organizationId: ctx.organizationId,
          actorId: ctx.userId,
          action: approve ? "registration.approve" : "registration.decline",
          entityType: "Registration",
          entityId: id,
        },
      });
    });
  } catch (e) {
    if (e instanceof Rejection) {
      return e.code === "DECIDED"
        ? { ok: false, code: "DECIDED", message: "This request was already decided.", status: 409 }
        : { ok: false, code: "SOLD_OUT", message: "That ticket type is sold out.", status: 409 };
    }
    throw e;
  }
  return { ok: true };
}
