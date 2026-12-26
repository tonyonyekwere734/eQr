import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { admissionCredential, rotateRetrievalToken, sha256Hex } from "@/lib/ticket";
import { ticketsForRetrievalToken } from "@/modules/tickets/retrieve";
import { issueTicketFor, makeEvent, makeOrg, makeTicketType, resetDb } from "./helpers";

beforeEach(resetDb);

async function one() {
  const org = await makeOrg();
  const ev = await makeEvent(org.id);
  const tt = await makeTicketType(ev.id);
  return { ev, tt, issued: await issueTicketFor(ev.id, tt.id) };
}

describe("ticket secrets", () => {
  it("stores only hashes: neither the QR credential nor the ticket link secret is in the database", async () => {
    const { issued } = await one();
    const ticket = await db.ticket.findUniqueOrThrow({ where: { id: issued.ticketId } });
    const reg = await db.registration.findUniqueOrThrow({ where: { id: issued.registrationId } });

    expect(ticket.admissionHash).toBe(sha256Hex(issued.credential));
    expect(reg.retrievalHash).toBe(sha256Hex(issued.retrievalToken));
    const dump = JSON.stringify({ ticket, reg });
    expect(dump).not.toContain(issued.credential);
    expect(dump).not.toContain(issued.retrievalToken);
  });

  it("keeps the three identifiers separate", async () => {
    const { issued } = await one();
    expect(issued.retrievalToken).not.toBe(issued.credential);
    expect(issued.credential.startsWith("TK1.")).toBe(true);
    expect(issued.displayCode).toMatch(/^TKT-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    // the printed code reveals nothing about the QR credential
    expect(issued.credential).not.toContain(issued.displayCode);
  });

  it("derives a different credential for every ticket", async () => {
    const { ev, tt, issued } = await one();
    const second = await issueTicketFor(ev.id, tt.id);
    expect(second.credential).not.toBe(issued.credential);
    expect(admissionCredential(issued.ticketId, 1)).toBe(issued.credential); // stable
    expect(admissionCredential(issued.ticketId, 2)).not.toBe(issued.credential); // a new version invalidates the old QR
  });

  it("refuses to work without a ticket secret", async () => {
    const saved = process.env.TICKET_SECRET;
    delete process.env.TICKET_SECRET;
    try {
      expect(() => admissionCredential("x", 1)).toThrow(/TICKET_SECRET/);
    } finally {
      process.env.TICKET_SECRET = saved;
    }
  });
});

describe("ticket page lookup", () => {
  it("finds the tickets from the link secret and derives the QR credential on demand", async () => {
    const { issued } = await one();
    const found = await ticketsForRetrievalToken(issued.retrievalToken);
    expect(found?.tickets).toHaveLength(1);
    expect(found?.tickets[0].credential).toBe(issued.credential);
    expect(found?.tickets[0].displayCode).toBe(issued.displayCode);
  });

  it("finds nothing for a wrong, empty or oversized token, or for the QR credential", async () => {
    const { issued } = await one();
    expect(await ticketsForRetrievalToken("not-a-real-token")).toBeNull();
    expect(await ticketsForRetrievalToken("")).toBeNull();
    expect(await ticketsForRetrievalToken("x".repeat(500))).toBeNull();
    expect(await ticketsForRetrievalToken(issued.credential)).toBeNull(); // the gate secret does not open the page
    expect(await ticketsForRetrievalToken(issued.hash)).toBeNull(); // nor does the stored hash
  });

  it("only shows a registration's own tickets", async () => {
    const { ev, tt, issued } = await one();
    const other = await issueTicketFor(ev.id, tt.id);
    const found = await ticketsForRetrievalToken(issued.retrievalToken);
    expect(found?.tickets.map((t) => t.id)).toEqual([issued.ticketId]);
    expect(found?.tickets.map((t) => t.id)).not.toContain(other.ticketId);
  });

  it("a new link kills the old one", async () => {
    const { issued } = await one();
    const fresh = await rotateRetrievalToken(db, issued.registrationId);
    expect(await ticketsForRetrievalToken(issued.retrievalToken)).toBeNull();
    expect((await ticketsForRetrievalToken(fresh))?.tickets).toHaveLength(1);
  });
});
