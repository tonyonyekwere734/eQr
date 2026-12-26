import { redirect } from "next/navigation";
import NewEventWizard from "@/components/NewEventWizard";
import { db } from "@/lib/db";
import { requireContext } from "@/lib/auth";
import { listTicketCategories } from "@/modules/tickets/categories";

export default async function NewEventPage() {
  const ctx = await requireContext();
  if (ctx.role === "GATE_STAFF") redirect("/scanner");

  const [cats, series, ticketTypes] = await Promise.all([
    db.eventCategory.findMany({ where: { active: true }, orderBy: { name: "asc" } }),
    db.series.findMany({ where: { organizationId: ctx.organizationId }, orderBy: { createdAt: "desc" } }),
    listTicketCategories(ctx.organizationId),
  ]);
  // "Other" always last
  const categories = [...cats.filter((c) => c.slug !== "other"), ...cats.filter((c) => c.slug === "other")]
    .map((c) => ({ id: c.id, name: c.name }));

  return (
    <NewEventWizard
      categories={categories}
      series={series.map((s) => ({ id: s.id, name: s.name, kind: s.kind }))}
      ticketTypes={ticketTypes}
    />
  );
}
