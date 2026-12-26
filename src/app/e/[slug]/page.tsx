import { notFound } from "next/navigation";
import PublicEvent from "@/components/PublicEvent";
import { getPublishedEvent } from "@/lib/publicEvent";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const event = await getPublishedEvent({ slug });
  if (!event) notFound();
  return <PublicEvent event={event} />;
}
