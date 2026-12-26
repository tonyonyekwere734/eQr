import { Prisma } from "../../generated/prisma/client";
import { db } from "@/lib/db";
import { fingerprint, normalizeCategoryName, slugify } from "@/lib/ticketCatalogue";

export type CategoryView = { id: string; name: string; group: string; description: string | null; mine: boolean };

// Standard types plus anything this organization suggested. Other organizations' suggestions are never shown.
export async function listTicketCategories(organizationId: string): Promise<CategoryView[]> {
  const rows = await db.ticketCategory.findMany({
    where: { active: true, OR: [{ organizationId: null, status: "APPROVED" }, { organizationId }] },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  return rows.map((c) => ({ id: c.id, name: c.name, group: c.group, description: c.description, mine: c.organizationId !== null }));
}

export type SuggestResult =
  | { ok: true; category: CategoryView; existing: boolean }
  | { ok: false; error: string; status: number };

// An organizer found a ticket type that is not on the list. It becomes usable for them straight away
// (PENDING) and joins the shared list after review. A name that already exists is returned instead of duplicated.
export async function suggestTicketCategory(
  ctx: { organizationId: string; userId: string },
  input: { name: string; description?: string | null },
): Promise<SuggestResult> {
  const checked = normalizeCategoryName(input.name);
  if (!checked.ok) return { ok: false, error: checked.error, status: 400 };
  const description = input.description?.trim().slice(0, 120) || null;

  const visible = await listTicketCategories(ctx.organizationId);
  const match = visible.find((c) => fingerprint(c.name) === fingerprint(checked.name));
  if (match) return { ok: true, category: match, existing: true };

  // Someone else's pending suggestion with the same name must not leak, and must not block this one
  const slug = `custom-${ctx.organizationId.slice(-6)}-${slugify(checked.name)}`;
  try {
    const row = await db.ticketCategory.create({
      data: { slug, name: checked.name, description, group: "Your suggestions", status: "PENDING", organizationId: ctx.organizationId, sortOrder: 1000 },
    });
    await db.auditLog.create({
      data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "ticketCategory.suggest", entityType: "TicketCategory", entityId: row.id },
    });
    return { ok: true, category: { id: row.id, name: row.name, group: row.group, description: row.description, mine: true }, existing: false };
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const again = (await listTicketCategories(ctx.organizationId)).find((c) => fingerprint(c.name) === fingerprint(checked.name));
      if (again) return { ok: true, category: again, existing: true };
    }
    throw e;
  }
}

