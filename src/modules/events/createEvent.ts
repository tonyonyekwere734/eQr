import { randomBytes } from "crypto";
import { Prisma } from "../../generated/prisma/client";
import { db } from "@/lib/db";
import { isAllowedCoverUrl } from "@/lib/cover";
import { slugify } from "@/lib/ticketCatalogue";
import { isValidTimeZone } from "@/lib/zone";

export type CreateEventInput = {
  categoryId: string;
  format: "SINGLE" | "TOUR" | "MULTI_DAY" | "RECURRING";
  seriesId?: string;
  seriesName?: string;
  name: string;
  city: string;
  venue: string;
  startsAt: Date;
  doorsAt: Date | null;
  timezone: string;
  coverImageUrl?: string | null;
  capacity: number;
  registrationMode: "OPEN" | "APPROVAL";
  // categoryId points at the standard ticket list; the ticket's name is copied from it
  tickets: { categoryId: string; description?: string | null; priceMinor: number; quantity: number }[];
};
export type CreateEventResult =
  | { ok: true; id: string }
  | { ok: false; code: string; message: string; status: number };

const fail = (code: string, message: string, status = 400) => ({ ok: false as const, code, message, status });

class Rejection extends Error {
  constructor(public result: ReturnType<typeof fail>) {
    super(result.code);
  }
}
const isUnique = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export async function createEvent(ctx: { organizationId: string; userId: string }, input: CreateEventInput): Promise<CreateEventResult> {
  if (input.doorsAt && input.doorsAt > input.startsAt) return fail("DOORS_AFTER_START", "Doors should open before the event starts.");
  if (!isValidTimeZone(input.timezone)) return fail("INVALID_TIMEZONE", "Pick a valid time zone.");
  if (input.coverImageUrl && !isAllowedCoverUrl(input.coverImageUrl)) return fail("INVALID_COVER", "That cover image is not valid. Upload it again.");
  const allocated = input.tickets.reduce((n, t) => n + t.quantity, 0);
  if (allocated > input.capacity) return fail("OVER_CAPACITY", "Tickets exceed the event capacity.");

  const category = await db.eventCategory.findFirst({ where: { id: input.categoryId, active: true } });
  if (!category) return fail("INVALID_CATEGORY", "Pick a valid event type.");

  // Ticket types must come from the standard list (or this organization's own suggestions), once each
  const ids = input.tickets.map((t) => t.categoryId);
  if (new Set(ids).size !== ids.length) return fail("DUPLICATE_TICKET_TYPE", "Each ticket type can be added only once.");
  const catalogue = await db.ticketCategory.findMany({
    where: { id: { in: ids }, active: true, OR: [{ organizationId: null, status: "APPROVED" }, { organizationId: ctx.organizationId }] },
  });
  if (catalogue.length !== ids.length) return fail("INVALID_TICKET_TYPE", "Pick ticket types from the list.");
  const byId = new Map(catalogue.map((c) => [c.id, c] as [string, typeof c]));

  const grouped = input.format !== "SINGLE";
  if (grouped && !input.seriesId && !input.seriesName) return fail("SERIES_REQUIRED", "Name the group this event belongs to.");

  const attempt = () =>
    db.$transaction(async (tx) => {
      let seriesId: string | null = null;
      if (grouped) {
        if (input.seriesId) {
          const existing = await tx.series.findFirst({ where: { id: input.seriesId, organizationId: ctx.organizationId } });
          if (!existing) throw new Rejection(fail("SERIES_NOT_FOUND", "That group was not found.", 404));
          // A tour event cannot be attached to a festival series, and so on
          if (existing.kind !== input.format) {
            throw new Rejection(fail("SERIES_KIND_MISMATCH", "That group is a different kind of event group.", 400));
          }
          seriesId = existing.id;
        } else {
          const created = await tx.series.create({
            data: { organizationId: ctx.organizationId, kind: input.format as "TOUR" | "MULTI_DAY" | "RECURRING", name: input.seriesName! },
          });
          seriesId = created.id;
        }
      }

      const ev = await tx.event.create({
        data: {
          organizationId: ctx.organizationId,
          seriesId,
          categoryId: category.id,
          name: input.name,
          slug: `${slugify(input.name) || "event"}-${randomBytes(4).toString("hex")}`,
          city: input.city,
          venue: input.venue,
          startsAt: input.startsAt,
          doorsAt: input.doorsAt,
          timezone: input.timezone,
          coverImageUrl: input.coverImageUrl ?? null,
          capacity: input.capacity,
          registrationMode: input.registrationMode,
          ticketTypes: {
            create: input.tickets.map((t) => ({
              categoryId: t.categoryId,
              name: byId.get(t.categoryId)!.name,
              description: t.description?.trim() || null,
              priceMinor: t.priceMinor,
              quantity: t.quantity,
              // Approval is chosen per ticket category. A new event starts with the choice made for the whole event.
              requiresApproval: input.registrationMode === "APPROVAL",
            })),
          },
        },
        include: { ticketTypes: true },
      });
      // Opening entries in the immutable inventory ledger
      await tx.inventoryLedger.createMany({
        data: [
          { eventId: ev.id, kind: "EVENT_CREATED" as const, deltaCapacity: ev.capacity, actorId: ctx.userId },
          ...ev.ticketTypes.map((t) => ({ eventId: ev.id, ticketTypeId: t.id, kind: "CATEGORY_CREATED" as const, deltaQuantity: t.quantity, actorId: ctx.userId })),
        ],
      });
      await tx.auditLog.create({
        data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "event.create", entityType: "Event", entityId: ev.id },
      });
      return ev;
    });

  try {
    try {
      const ev = await attempt();
      return { ok: true, id: ev.id };
    } catch (e) {
      if (isUnique(e)) {
        // slug collision: a fresh random suffix is generated on the retry
        const ev = await attempt();
        return { ok: true, id: ev.id };
      }
      throw e;
    }
  } catch (e) {
    if (e instanceof Rejection) return e.result;
    throw e;
  }
}

