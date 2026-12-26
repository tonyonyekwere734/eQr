import { beforeEach, describe, expect, it } from "vitest";
import { processScan } from "@/lib/scan";
import { buildRoster, listScannableEvents } from "@/modules/checkin/roster";
import { issueTicketFor, makeEvent, makeMember, makeOrg, makeTicketType, resetDb } from "./helpers";

beforeEach(resetDb);

describe("the offline guest list", () => {
  it("carries hashes of QR credentials, never the credentials", async () => {
    const org = await makeOrg();
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);
    const a = await issueTicketFor(ev.id, tt.id);
    const b = await issueTicketFor(ev.id, tt.id);

    const roster = await buildRoster({ organizationId: org.id }, ev.id);
    expect(roster?.tickets).toHaveLength(2);
    for (const t of roster!.tickets) expect(t.h).toMatch(/^[0-9a-f]{64}$/);
    expect(roster!.tickets.map((t) => t.h).sort()).toEqual([a.hash, b.hash].sort());

    const text = JSON.stringify(roster);
    expect(text).not.toContain("TK1."); // no credential
    expect(text).not.toContain(a.credential);
    expect(text).not.toContain(a.retrievalToken); // no ticket-page secret
  });

  it("shows who is already in, and expires so the phone deletes it", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id, "GATE_STAFF");
    const ev = await makeEvent(org.id);
    const tt = await makeTicketType(ev.id);
    const a = await issueTicketFor(ev.id, tt.id);
    await issueTicketFor(ev.id, tt.id);
    await processScan(ctx, { eventId: ev.id, kind: "hash", value: a.hash, clientScanId: "roster-scan-aaaa", scannedAt: new Date(), offline: false });

    const roster = await buildRoster({ organizationId: org.id }, ev.id);
    expect(roster!.tickets.filter((t) => t.s === "C")).toHaveLength(1);
    expect(roster!.tickets.filter((t) => t.s === "V")).toHaveLength(1);
    expect(new Date(roster!.expiresAt).getTime()).toBeGreaterThan(Date.now() + 11 * 3_600_000);
  });

  it("is not available to another organization", async () => {
    const org = await makeOrg();
    const other = await makeOrg("Other");
    const ev = await makeEvent(org.id);
    expect(await buildRoster({ organizationId: other.id }, ev.id)).toBeNull();
  });

  it("lists only published, current events for the picker", async () => {
    const org = await makeOrg();
    await makeEvent(org.id, { status: "DRAFT" });
    const live = await makeEvent(org.id);
    const events = await listScannableEvents({ organizationId: org.id });
    expect(events.map((e) => e.id)).toEqual([live.id]);
  });
});
