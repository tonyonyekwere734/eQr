import { createHash, createHmac, randomBytes, randomUUID } from "crypto";
import type { Prisma } from "../generated/prisma/client";

type Tx = Prisma.TransactionClient;

// No 0/O/1/I/L so codes can be read out loud at a gate
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

// Three different things, kept apart on purpose:
//  1. retrieval secret   - in the ticket page link. Opens the ticket page. Stored only as a hash.
//  2. admission credential - the QR code content. Used only at the gate. Never stored: derived on demand.
//  3. display code       - TKT-XXXX-XXXX, for reading aloud and manual entry. Not a secret.
export const CREDENTIAL_PREFIX = "TK1.";

export const sha256Hex = (v: string) => createHash("sha256").update(v).digest("hex");

function secret() {
  const s = process.env.TICKET_SECRET;
  if (!s || s.length < 32) {
    throw new Error(
      "TICKET_SECRET is missing or too short. Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64url'))\"",
    );
  }
  return s;
}

// The QR content. Derived from the ticket id and version with a server-only key, so the database
// never holds it: a database leak cannot be used to forge tickets, and a stolen gate phone
// (which only holds hashes) cannot either.
export function admissionCredential(ticketId: string, version: number) {
  const mac = createHmac("sha256", secret()).update(`admission:${ticketId}:${version}`).digest("base64url").slice(0, 32);
  return CREDENTIAL_PREFIX + mac;
}
export const admissionHash = (ticketId: string, version = 1) => sha256Hex(admissionCredential(ticketId, version));

export const newRetrievalToken = () => randomBytes(16).toString("base64url");

export function newDisplayCode() {
  const b = randomBytes(8);
  let s = "";
  for (let i = 0; i < 8; i++) s += ALPHABET[b[i] % ALPHABET.length];
  return `TKT-${s.slice(0, 4)}-${s.slice(4)}`;
}

// Atomic stock claim for a sale that needs no payment step (a free ticket confirmed straight away).
// Returns false if there is not enough left. Two people grabbing the last ticket: only one UPDATE matches.
// Every inventory change is also written to the immutable ledger.
export async function reserveStock(tx: Tx, ticketTypeId: string, eventId: string, qty = 1) {
  const n = await tx.$executeRaw`
    UPDATE "TicketType" SET "sold" = "sold" + ${qty}
    WHERE "id" = ${ticketTypeId} AND "eventId" = ${eventId}
      AND "sold" + "reserved" + ${qty} <= "quantity"`;
  if (n !== 1) return false;
  await tx.inventoryLedger.create({ data: { eventId, ticketTypeId, kind: "SOLD", deltaSold: qty } });
  return true;
}

export async function issueTicket(tx: Tx, p: { eventId: string; registrationId: string; ticketTypeId: string; orderId?: string | null }) {
  const id = randomUUID(); // chosen here because the credential is derived from it
  const ticket = await tx.ticket.create({
    data: { id, ...p, admissionHash: admissionHash(id, 1), displayCode: newDisplayCode() },
  });
  await tx.inventoryLedger.create({
    data: { eventId: p.eventId, ticketTypeId: p.ticketTypeId, orderId: p.orderId ?? null, ticketId: ticket.id, kind: "ISSUED" },
  });
  return ticket;
}

// Creates a fresh ticket-page link for a registration. Any older link stops working.
// Returns the secret once: only its hash is stored.
export async function rotateRetrievalToken(client: Pick<Tx, "registration">, registrationId: string) {
  const token = newRetrievalToken();
  await client.registration.update({
    where: { id: registrationId },
    data: { retrievalHash: sha256Hex(token), retrievalIssuedAt: new Date() },
  });
  return token;
}

