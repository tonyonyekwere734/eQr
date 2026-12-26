import { db } from "@/lib/db";

export type PublicEventData = NonNullable<Awaited<ReturnType<typeof getPublishedEvent>>>;

export function getPublishedEvent(where: { slug: string } | { id: string }) {
  return db.event.findFirst({
    where: { ...where, status: "PUBLISHED" as const },
    include: { category: true, organization: true, series: true, ticketTypes: { orderBy: { priceMinor: "desc" } } },
  });
}
