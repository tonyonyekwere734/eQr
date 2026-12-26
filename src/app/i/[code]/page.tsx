import { notFound } from "next/navigation";
import PublicEvent from "@/components/PublicEvent";
import { db } from "@/lib/db";
import { getPublishedEvent } from "@/lib/publicEvent";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const link = await db.inviteLink.findFirst({ where: { code, active: true } });
  if (!link) notFound();
  const event = await getPublishedEvent({ id: link.eventId });
  if (!event) notFound();
  return <PublicEvent event={event} inviteCode={link.code} forceApproval={link.forceApproval} />;
}
