import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { processScan } from "@/lib/scan";
import { issueTicketFor, makeEvent, makeMember, makeOrg, makeTicketType, resetDb } from "./helpers";

beforeEach(resetDb);

type Ctx = { organizationId: string; memberId: string };
type Probe = { kind: "hash" | "code"; value: string };

async function setup() {
  const org = await makeOrg();
  const { ctx } = await makeMember(org.id, "GATE_STAFF");
  const ev = await makeEvent(org.id);
  const tt = await makeTicketType(ev.id);
  const issued = await issueTicketFor(ev.id, tt.id);
  // pretend the ticket was issued an hour ago, so realistic scan times fall after it
  await db.ticket.update({ where: { id: issued.ticketId }, data: { createdAt: new Date(Date.now() - 3_600_000) } });
  return { org, ctx, ev, tt, issued, qr: { kind: "hash", value: issued.hash } as Probe };
}
const scan = (ctx: Ctx, eventId: string, p: Probe, id: string, extra: { offline?: boolean; scannedAt?: Date; deviceId?: string } = {}) =>
  processScan(ctx, { eventId, kind: p.kind, value: p.value, clientScanId: id, scannedAt: extra.scannedAt ?? new Date(), offline: extra.offline ?? false, deviceId: extra.deviceId });

describe("check-in", () => {
  it("admits a ticket once, then reports it as already used", async () => {
    const { ctx, ev, qr } = await setup();
    expect((await scan(ctx, ev.id, qr, "scan-0001-aaaa")).result).toBe("VALID");
    expect((await scan(ctx, ev.id, qr, "scan-0002-aaaa")).result).toBe("DUPLICATE");
  });

  it("admits exactly one of many simultaneous scans of the same ticket", async () => {
    const { ctx, ev, qr } = await setup();
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => scan(ctx, ev.id, qr, `scan-par-${i}-aaaa`)));
    expect(results.filter((r) => r.result === "VALID")).toHaveLength(1);
    expect(results.filter((r) => r.result === "DUPLICATE")).toHaveLength(5);
    expect(await db.scan.count()).toBe(6); // every attempt is recorded
  });

  it("accepts the printed ticket code, in any letter case", async () => {
    const { ctx, ev, issued } = await setup();
    const r = await scan(ctx, ev.id, { kind: "code", value: issued.displayCode.toLowerCase() }, "scan-code-aaaa");
    expect(r.result).toBe("VALID");
    expect(r.name).toBe("Guest");
  });

  it("does not accept the raw QR credential where a hash is expected", async () => {
    const { ctx, ev, issued } = await setup();
    expect((await scan(ctx, ev.id, { kind: "hash", value: issued.credential }, "scan-raw-aaaa")).result).toBe("INVALID");
    expect((await db.ticket.findUniqueOrThrow({ where: { id: issued.ticketId } })).status).toBe("VALID");
  });

  it("rejects unknown codes without touching any ticket", async () => {
    const { ctx, ev, issued } = await setup();
    expect((await scan(ctx, ev.id, { kind: "hash", value: "0".repeat(64) }, "scan-bad-aaaa")).result).toBe("INVALID");
    expect((await db.ticket.findUniqueOrThrow({ where: { id: issued.ticketId } })).status).toBe("VALID");
  });
});

describe("repeated scan ids", () => {
  it("answers a repeated scan id with the first answer and stores it once", async () => {
    const { ctx, ev, qr } = await setup();
    const a = await scan(ctx, ev.id, qr, "scan-same-aaaa");
    const b = await scan(ctx, ev.id, qr, "scan-same-aaaa");
    expect(a.result).toBe("VALID");
    expect(b.result).toBe("VALID");
    expect(await db.scan.count()).toBe(1);
  });

  it("refuses an id reused by another staff member, or for a different ticket", async () => {
    const { org, ctx, ev, tt, qr } = await setup();
    const { ctx: other } = await makeMember(org.id, "GATE_STAFF");
    const second = await issueTicketFor(ev.id, tt.id);

    await scan(ctx, ev.id, qr, "scan-owned-aaaa");
    expect(await scan(other, ev.id, qr, "scan-owned-aaaa")).toMatchObject({ result: "REJECTED", reason: "ID_REUSED" });
    expect(await scan(ctx, ev.id, { kind: "hash", value: second.hash }, "scan-owned-aaaa")).toMatchObject({ result: "REJECTED", reason: "ID_REUSED" });
    // the second ticket was not touched by the refused attempt
    expect((await db.ticket.findUniqueOrThrow({ where: { id: second.ticketId } })).status).toBe("VALID");
  });
});

describe("isolation", () => {
  it("does not recognise another organization's tickets", async () => {
    const { ev, qr, issued } = await setup();
    const other = await makeOrg("Other");
    const { ctx: otherCtx } = await makeMember(other.id, "GATE_STAFF");
    expect(await scan(otherCtx, ev.id, qr, "scan-xorg-aaaa")).toMatchObject({ result: "REJECTED", reason: "EVENT_NOT_FOUND" });
    const otherEvent = await makeEvent(other.id);
    expect((await scan(otherCtx, otherEvent.id, qr, "scan-xorg-bbbb")).result).toBe("INVALID");
    expect((await db.ticket.findUniqueOrThrow({ where: { id: issued.ticketId } })).status).toBe("VALID");
  });

  it("flags a ticket for a different event of the same organization", async () => {
    const { org, ctx, qr, issued } = await setup();
    const other = await makeEvent(org.id);
    expect((await scan(ctx, other.id, qr, "scan-wrong-aaaa")).result).toBe("WRONG_EVENT");
    expect((await db.ticket.findUniqueOrThrow({ where: { id: issued.ticketId } })).status).toBe("VALID");
  });
});

describe("offline reconciliation", () => {
  it("counts the earliest scan as the real entry when two gates both admitted the ticket", async () => {
    const { ctx, ev, qr, issued } = await setup();
    const earlier = new Date(Date.now() - 60_000);

    expect((await scan(ctx, ev.id, qr, "scan-online-aaaa")).result).toBe("VALID");
    const late = await scan(ctx, ev.id, qr, "scan-offline-aaaa", { offline: true, scannedAt: earlier });

    expect(late.result).toBe("VALID");
    const scans = await db.scan.findMany({ orderBy: { scannedAt: "asc" } });
    expect(scans.map((s) => s.result)).toEqual(["VALID", "DUPLICATE"]);
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id: issued.ticketId } });
    expect(ticket.checkedInAt?.getTime()).toBe(earlier.getTime());
  });

  it("marks a later offline scan as a duplicate", async () => {
    const { ctx, ev, qr } = await setup();
    await scan(ctx, ev.id, qr, "scan-first-aaaa");
    const later = await scan(ctx, ev.id, qr, "scan-late-aaaa", { offline: true, scannedAt: new Date(Date.now() + 30_000) });
    expect(later.result).toBe("DUPLICATE");
  });

  it("does not trust the phone's clock: old or future times are clamped and flagged", async () => {
    const { ctx, ev, org, tt } = await setup();
    const a = await issueTicketFor(ev.id, tt.id);
    const b = await issueTicketFor(ev.id, tt.id);
    await db.ticket.updateMany({ where: { id: { in: [a.ticketId, b.ticketId] } }, data: { createdAt: new Date(Date.now() - 30 * 86_400_000) } });

    const old = await scan(ctx, ev.id, { kind: "hash", value: a.hash }, "scan-old-aaaaa", { offline: true, scannedAt: new Date(Date.now() - 20 * 86_400_000) });
    expect(old.result).toBe("VALID");
    expect(old.timeAdjusted).toBe(true);
    const stored = await db.scan.findUniqueOrThrow({ where: { clientScanId: "scan-old-aaaaa" } });
    expect(Date.now() - stored.scannedAt.getTime()).toBeLessThan(73 * 3_600_000); // never older than 72h

    const future = await scan(ctx, ev.id, { kind: "hash", value: b.hash }, "scan-future-aaa", { offline: true, scannedAt: new Date(Date.now() + 3_600_000) });
    expect(future.timeAdjusted).toBe(true);
    expect((await db.scan.findUniqueOrThrow({ where: { clientScanId: "scan-future-aaa" } })).scannedAt.getTime()).toBeLessThanOrEqual(Date.now());
    expect(org.id).toBeTruthy();
  });
});
