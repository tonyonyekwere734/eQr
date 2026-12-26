import type { Metadata } from "next";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import Hero from "@/components/Hero";
import CopyLink from "@/components/CopyLink";
import { dateTime, zoneLabel } from "@/lib/format";
import { ticketsForRetrievalToken } from "@/modules/tickets/retrieve";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Your ticket", robots: { index: false, follow: false } };

export default async function TicketPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const found = await ticketsForRetrievalToken(token);
  if (!found) notFound();

  const cards = await Promise.all(
    found.tickets.map(async (t) => ({
      ...t,
      svg: await QRCode.toString(t.credential, { type: "svg", margin: 1, color: { dark: "#14111A", light: "#FFFFFF" } }),
    })),
  );

  return (
    <main className="screen public">
      <h1 className="d">{cards.length > 1 ? `Your tickets (${cards.length})` : "Your ticket"}</h1>

      {cards.map((t) => {
        const status =
          t.status === "VALID" ? { text: "Valid · Unused", cls: "chip ok" }
          : t.status === "CHECKED_IN" ? { text: "Checked in", cls: "chip warn" }
          : { text: "Void", cls: "chip bad" };
        return (
          <div key={t.id} className="stack">
            <div className="row"><span className={status.cls}>{status.text}</span></div>
            <div className="ticket">
              <Hero cover={found.event.coverImageUrl} height={150} radius={0}>
                <div className="poster-label ticket-kicker">{found.event.city.toUpperCase()}</div>
                <div className="poster-title d ticket-title">{found.event.name}</div>
              </Hero>
              <div className="ticket-body">
                <div className="qr" role="img" aria-label="Ticket QR code" dangerouslySetInnerHTML={{ __html: t.svg }} />
                <div className="ticket-code">{t.displayCode}</div>
              </div>
              <div className="perf"><i /></div>
              <div className="ticket-facts">
                <div><span>NAME</span><b>{found.attendeeName}</b></div>
                <div><span>TYPE</span><b>{t.typeName}</b></div>
                <div><span>DATE</span><b>{dateTime(found.event.startsAt, found.event.timezone)} {zoneLabel(found.event.timezone)}</b></div>
                <div><span>VENUE</span><b>{found.event.venue}</b></div>
              </div>
            </div>
          </div>
        );
      })}

      <p className="muted small center">One scan per ticket. Brighten your screen at the gate. Keep this link private: anyone who has it can open your ticket.</p>
      <CopyLink path={`/t/${token}`} label="Copy ticket link" />
    </main>
  );
}
