import { db } from "@/lib/db";
import { admissionCredential, sha256Hex } from "@/lib/ticket";

// Finds a registration's tickets from the secret in the ticket page link.
// The QR credential of each ticket is derived here, at display time, and is never stored.
export async function ticketsForRetrievalToken(token: string) {
  if (!token || token.length > 100) return null;
  const reg = await db.registration.findUnique({
    where: { retrievalHash: sha256Hex(token) },
    include: {
      event: true,
      attendee: true,
      tickets: { include: { ticketType: true }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!reg || reg.tickets.length === 0) return null;
  return {
    event: reg.event,
    attendeeName: reg.attendee.name,
    tickets: reg.tickets.map((t) => ({
      id: t.id,
      displayCode: t.displayCode,
      status: t.status,
      typeName: t.ticketType.name,
      credential: admissionCredential(t.id, t.credentialVersion),
    })),
  };
}
