import { Prisma, type ScanResult } from "../generated/prisma/client";
import { db } from "@/lib/db";
import { sha256Hex } from "@/lib/ticket";

// kind "hash": value is the SHA-256 (hex) of the scanned QR content, computed on the phone,
//              so the server never needs to see the credential itself.
// kind "code": value is the printed display code (TKT-XXXX-XXXX), typed or chosen from a search.
export type ScanInput = {
  eventId: string;
  kind: "hash" | "code";
  value: string;
  clientScanId: string;
  scannedAt: Date;
  offline: boolean;
  deviceId?: string;
};
export type ScanOutcome = {
  clientScanId: string;
  result: ScanResult | "REJECTED";
  reason?: "ID_REUSED" | "EVENT_NOT_FOUND";
  name?: string;
  type?: string;
  code?: string;
  checkedInAt?: string;
  timeAdjusted?: boolean;
};
type Ctx = { organizationId: string; memberId: string };
type TicketFull = Prisma.TicketGetPayload<{ include: { ticketType: true; registration: { include: { attendee: true } } } }>;

const MAX_OFFLINE_AGE_MS = 72 * 3600_000; // a scan older than this is clamped
const CLOCK_TOLERANCE_MS = 120_000; // phones' clocks are never exact

function outcome(clientScanId: string, result: ScanResult, t: TicketFull | null, at?: Date | null, timeAdjusted = false): ScanOutcome {
  const when = at ?? t?.checkedInAt ?? null;
  return {
    clientScanId,
    result,
    name: t?.registration.attendee.name,
    type: t?.ticketType.name,
    code: t?.displayCode,
    checkedInAt: when ? when.toISOString() : undefined,
    timeAdjusted: timeAdjusted || undefined,
  };
}

async function once(ctx: Ctx, s: ScanInput): Promise<ScanOutcome> {
  const value = s.value.trim();
  const requestHash = sha256Hex(`${s.eventId}|${s.kind}|${value}`);

  return db.$transaction(async (tx) => {
    const event = await tx.event.findFirst({ where: { id: s.eventId, organizationId: ctx.organizationId }, select: { id: true } });
    if (!event) return { clientScanId: s.clientScanId, result: "REJECTED" as const, reason: "EVENT_NOT_FOUND" as const };

    // Idempotent AND bound to its origin: the same id is only honoured for the same staff member,
    // event and payload. Anything else is refused instead of returning someone else's answer.
    const done = await tx.scan.findUnique({
      where: { clientScanId: s.clientScanId },
      include: { ticket: { include: { ticketType: true, registration: { include: { attendee: true } } } } },
    });
    if (done) {
      if (done.memberId !== ctx.memberId || done.eventId !== s.eventId || done.requestHash !== requestHash) {
        return { clientScanId: s.clientScanId, result: "REJECTED" as const, reason: "ID_REUSED" as const };
      }
      return outcome(s.clientScanId, done.result, done.ticket, null, done.timeAdjusted);
    }

    const ticket = await tx.ticket.findFirst({
      where: {
        event: { organizationId: ctx.organizationId }, // tickets are only ever looked up inside the organization
        ...(s.kind === "hash" ? { admissionHash: value.toLowerCase() } : { displayCode: value.toUpperCase() }),
      },
      include: { ticketType: true, registration: { include: { attendee: true } } },
    });

    // The device clock is not trusted. A scan cannot be in the future, cannot be older than 72 hours,
    // and cannot predate the ticket itself. Out-of-range times are clamped and flagged.
    const received = Date.now();
    let at = s.scannedAt.getTime();
    let timeAdjusted = false;
    if (at > received) {
      if (at - received > CLOCK_TOLERANCE_MS) timeAdjusted = true;
      at = received;
    }
    const floor = Math.max(received - MAX_OFFLINE_AGE_MS, ticket ? ticket.createdAt.getTime() : 0);
    if (at < floor) {
      at = floor;
      timeAdjusted = true;
    }
    const scannedAt = new Date(at);

    let result: ScanResult;
    let admittedAt: Date | null = null;
    if (!ticket || ticket.status === "VOID") {
      result = "INVALID";
    } else if (ticket.eventId !== s.eventId) {
      result = "WRONG_EVENT";
    } else {
      // One winner under concurrent scans: only an update that still sees VALID succeeds
      const claimed = await tx.ticket.updateMany({
        where: { id: ticket.id, status: "VALID" },
        data: { status: "CHECKED_IN", checkedInAt: scannedAt },
      });
      if (claimed.count === 1) {
        result = "VALID";
        admittedAt = scannedAt;
      } else {
        result = "DUPLICATE";
        if (s.offline) {
          // Two offline gates may both have admitted this ticket. The earliest (clamped) scan is recorded as the entry.
          // This is a best-effort policy, not proof of who walked in first.
          const prev = await tx.scan.findFirst({ where: { ticketId: ticket.id, result: "VALID" } });
          if (prev && prev.scannedAt > scannedAt) {
            await tx.scan.update({ where: { id: prev.id }, data: { result: "DUPLICATE" } });
            await tx.ticket.update({ where: { id: ticket.id }, data: { checkedInAt: scannedAt } });
            result = "VALID";
            admittedAt = scannedAt;
          }
        }
      }
    }

    await tx.scan.create({
      data: {
        eventId: s.eventId,
        ticketId: ticket?.id ?? null,
        memberId: ctx.memberId,
        result,
        deviceId: s.deviceId ?? null,
        clientScanId: s.clientScanId,
        scannedAt,
        wasOffline: s.offline,
        requestHash,
        timeAdjusted,
      },
    });
    return outcome(s.clientScanId, result, ticket, admittedAt, timeAdjusted);
  });
}

export async function processScan(ctx: Ctx, s: ScanInput): Promise<ScanOutcome> {
  try {
    return await once(ctx, s);
  } catch (e) {
    // A parallel request stored the same clientScanId first: re-run and return its answer
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") return once(ctx, s);
    throw e;
  }
}

