import { randomBytes } from "node:crypto";
import { Prisma } from "../../generated/prisma/client";
import { db } from "@/lib/db";
import { sendMail } from "@/lib/mail";
import { eventChangedMail } from "@/lib/eventMail";
import { dateTime, money } from "@/lib/format";
import { isValidTimeZone } from "@/lib/zone";
import {
  EVENT_FIELD_LABELS, diffEvent, publishBlockers, validateCapacity, validateNewTicketType, validateTicketTypeEdit,
  type EventFields, type TicketSalesState,
} from "@/modules/events/rules";

export class EventError extends Error {
  constructor(public code: string, message: string, public status = 400) {
    super(message);
  }
}

type Tx = Prisma.TransactionClient;
export type EventCtx = { organizationId: string; userId: string };

// Edits to one event run one at a time, so two people cannot both spend the last of the capacity.
const lockEvent = (tx: Tx, id: string) => tx.$queryRaw`SELECT "id" FROM "Event" WHERE "id" = ${id} FOR UPDATE`;

async function loadEvent(tx: Tx, ctx: EventCtx, id: string) {
  const ev = await tx.event.findFirst({ where: { id, organizationId: ctx.organizationId } });
  if (!ev) throw new EventError("NOT_FOUND", "Event not found.", 404);
  return ev;
}
const assertEditable = (ev: { status: string }) => {
  if (ev.status === "CANCELLED" || ev.status === "COMPLETED") throw new EventError("LOCKED", "This event can no longer be changed.", 409);
};

async function figures(tx: Tx, eventId: string) {
  const [sum, issued] = await Promise.all([
    tx.ticketType.aggregate({ where: { eventId }, _sum: { quantity: true } }),
    tx.ticket.count({ where: { eventId, status: { not: "VOID" } } }),
  ]);
  return { allocated: sum._sum.quantity ?? 0, issued };
}

const pickFields = (e: EventFields): EventFields => ({
  name: e.name, description: e.description, city: e.city, venue: e.venue, startsAt: e.startsAt, doorsAt: e.doorsAt,
  timezone: e.timezone, capacity: e.capacity, coverImageUrl: e.coverImageUrl,
});

// ---------- Publishing and deleting ----------

export async function publishEvent(ctx: EventCtx, id: string) {
  await db.$transaction(async (tx) => {
    await lockEvent(tx, id);
    const ev = await loadEvent(tx, ctx, id);
    if (ev.status === "PUBLISHED") throw new EventError("ALREADY_PUBLISHED", "This event is already published.", 409);
    assertEditable(ev);
    const blockers = publishBlockers(ev, await tx.ticketType.count({ where: { eventId: id } }));
    if (blockers.length) throw new EventError("NOT_READY", `Before publishing: ${blockers.join(" ")}`);
    await tx.event.update({ where: { id }, data: { status: "PUBLISHED", publishedAt: ev.publishedAt ?? new Date() } });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "event.publish", entityType: "Event", entityId: id } });
  });
}

// Only an event that was never published and has no registrations or tickets can be deleted
export async function deleteDraft(ctx: EventCtx, id: string) {
  await db.$transaction(async (tx) => {
    await lockEvent(tx, id);
    const ev = await loadEvent(tx, ctx, id);
    if (ev.status !== "DRAFT" || ev.publishedAt) throw new EventError("PUBLISHED", "A published event cannot be deleted.", 409);
    const [regs, tickets] = await Promise.all([tx.registration.count({ where: { eventId: id } }), tx.ticket.count({ where: { eventId: id } })]);
    if (regs || tickets) throw new EventError("HAS_GUESTS", "This event already has registrations, so it cannot be deleted.", 409);
    await tx.inviteLink.deleteMany({ where: { eventId: id } });
    await tx.ticketType.deleteMany({ where: { eventId: id } });
    await tx.event.delete({ where: { id } });
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "event.delete_draft", entityType: "Event", entityId: id, metadata: { name: ev.name } } });
  });
}

// ---------- Editing ----------

export type EventPatch = Partial<{
  name: string; description: string | null; city: string; venue: string;
  startsAt: Date; doorsAt: Date | null; timezone: string; capacity: number; coverImageUrl: string | null;
}>;

export async function updateEvent(ctx: EventCtx, id: string, patch: EventPatch, baseUrl: string): Promise<{ changed: number }> {
  const out = await db.$transaction(async (tx) => {
    await lockEvent(tx, id);
    const ev = await loadEvent(tx, ctx, id);
    assertEditable(ev);
    const before = pickFields(ev);
    const after: EventFields = { ...before };
    for (const [k, v] of Object.entries(patch)) if (v !== undefined) (after as Record<string, unknown>)[k] = v;
    after.name = after.name.trim();
    after.city = after.city.trim();
    after.venue = after.venue.trim();
    after.description = after.description?.trim() ? after.description.trim() : null;
    if (after.name.length < 2 || after.name.length > 120) throw new EventError("INVALID", "Give the event a name.");
    if (!after.city || !after.venue) throw new EventError("INVALID", "Say where it takes place.");
    if (!isValidTimeZone(after.timezone)) throw new EventError("INVALID", "Pick a valid time zone.");
    if (Number.isNaN(after.startsAt.getTime())) throw new EventError("INVALID", "Set a valid start time.");

    const figs = await figures(tx, id);
    if (after.capacity !== before.capacity) {
      const problem = validateCapacity(after.capacity, figs);
      if (problem) throw new EventError("CAPACITY", problem, 409);
    }
    const changes = diffEvent(before, after);
    if (!changes.length) return { changed: 0 as const };

    await tx.event.update({ where: { id }, data: after });
    if (after.capacity !== before.capacity) {
      await tx.inventoryLedger.create({
        data: { eventId: id, kind: "CAPACITY_CHANGED", deltaCapacity: after.capacity - before.capacity, actorId: ctx.userId },
      });
    }
    const published = ev.status === "PUBLISHED";
    const batchId = randomBytes(8).toString("hex");
    if (published) {
      await tx.eventChange.createMany({
        data: changes.map((c) => ({
          eventId: id, organizationId: ctx.organizationId, actorId: ctx.userId, batchId, field: c.field,
          oldValue: (c.oldValue ?? Prisma.JsonNull) as Prisma.InputJsonValue, newValue: (c.newValue ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        })),
      });
    }
    await tx.auditLog.create({
      data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "event.update", entityType: "Event", entityId: id, metadata: { fields: changes.map((c) => c.field) } },
    });
    const show = (field: string, v: unknown) => {
      if (v === null || v === undefined || v === "") return "(empty)";
      if (field === "startsAt" || field === "doorsAt") return dateTime(new Date(String(v)), after.timezone);
      if (field === "description" || field === "coverImageUrl") return "updated";
      return String(v);
    };
    const lines = changes.map((c) =>
      c.field === "description" || c.field === "coverImageUrl"
        ? `${EVENT_FIELD_LABELS[c.field as keyof EventFields]}: updated`
        : `${EVENT_FIELD_LABELS[c.field as keyof EventFields]}: ${show(c.field, c.oldValue)} â†’ ${show(c.field, c.newValue)}`);
    return { changed: changes.length, published, lines, name: after.name, slug: ev.slug };
  });
  if (out.changed && out.published) await notifyAttendees(id, out.name, out.slug, out.lines, baseUrl);
  return { changed: out.changed };
}

// ---------- Ticket categories on an event ----------

export async function addTicketType(
  ctx: EventCtx, eventId: string, input: { categoryId: string; description?: string | null; priceMinor: number; quantity: number }, baseUrl: string,
) {
  const out = await db.$transaction(async (tx) => {
    await lockEvent(tx, eventId);
    const ev = await loadEvent(tx, ctx, eventId);
    assertEditable(ev);
    const cat = await tx.ticketCategory.findFirst({
      where: { id: input.categoryId, active: true, OR: [{ organizationId: null, status: "APPROVED" }, { organizationId: ctx.organizationId }] },
    });
    if (!cat) throw new EventError("INVALID_TICKET_TYPE", "Pick a ticket type from the list.");
    if (await tx.ticketType.count({ where: { eventId, categoryId: cat.id } })) throw new EventError("DUPLICATE", "This ticket type is already on the event.", 409);
    const { allocated } = await figures(tx, eventId);
    const problem = validateNewTicketType(input, { capacity: ev.capacity, allocated });
    if (problem) throw new EventError("INVALID", problem, 409);
    const tt = await tx.ticketType.create({
      data: { eventId, categoryId: cat.id, name: cat.name, description: input.description?.trim() || null, priceMinor: input.priceMinor, quantity: input.quantity },
    });
    await tx.inventoryLedger.create({
      data: { eventId, ticketTypeId: tt.id, kind: "CATEGORY_CREATED", deltaQuantity: input.quantity, actorId: ctx.userId },
    });
    const published = ev.status === "PUBLISHED";
    if (published) {
      await tx.eventChange.create({
        data: { eventId, organizationId: ctx.organizationId, actorId: ctx.userId, batchId: randomBytes(8).toString("hex"), field: `Ticket added: ${cat.name}`, oldValue: undefined, newValue: `${input.quantity} at ${money(input.priceMinor, ev.currency)}` },
      });
    }
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "ticket_type.add", entityType: "TicketType", entityId: tt.id } });
    return { id: tt.id, published, name: ev.name, slug: ev.slug, line: `New ticket available: ${cat.name} (${money(input.priceMinor, ev.currency)})` };
  });
  if (out.published) await notifyAttendees(eventId, out.name, out.slug, [out.line], baseUrl);
  return { id: out.id };
}

export async function updateTicketType(
  ctx: EventCtx, eventId: string, typeId: string, patch: { priceMinor?: number; quantity?: number; salesState?: TicketSalesState }, baseUrl: string,
) {
  const out = await db.$transaction(async (tx) => {
    await lockEvent(tx, eventId);
    const ev = await loadEvent(tx, ctx, eventId);
    assertEditable(ev);
    const tt = await tx.ticketType.findFirst({ where: { id: typeId, eventId } });
    if (!tt) throw new EventError("NOT_FOUND", "Ticket type not found.", 404);
    const published = ev.status === "PUBLISHED";
    const { allocated } = await figures(tx, eventId);
    const problem = validateTicketTypeEdit(published, tt, patch, { capacity: ev.capacity, allocated });
    if (problem) throw new EventError("LOCKED", problem, 409);

    const data: Prisma.TicketTypeUpdateInput = {};
    const logs: { field: string; oldValue: string | number; newValue: string | number; line: string }[] = [];
    if (patch.priceMinor !== undefined && patch.priceMinor !== tt.priceMinor) {
      data.priceMinor = patch.priceMinor; // only reachable before publication
    }
    if (patch.quantity !== undefined && patch.quantity !== tt.quantity) {
      data.quantity = patch.quantity;
      logs.push({ field: `${tt.name}: quantity`, oldValue: tt.quantity, newValue: patch.quantity, line: `${tt.name}: more tickets released (${tt.quantity} â†’ ${patch.quantity})` });
    }
    if (patch.salesState && patch.salesState !== tt.salesState) {
      data.salesState = patch.salesState;
      const word = patch.salesState === "OPEN" ? "reopened" : patch.salesState === "PAUSED" ? "temporarily unavailable" : "closed to new sales";
      logs.push({ field: `${tt.name}: sales`, oldValue: tt.salesState, newValue: patch.salesState, line: `${tt.name} tickets are ${word}` });
    }
    if (!Object.keys(data).length) return { changed: 0 as const };
    await tx.ticketType.update({ where: { id: typeId }, data });
    if (patch.quantity !== undefined && patch.quantity !== tt.quantity) {
      await tx.inventoryLedger.create({
        data: { eventId, ticketTypeId: typeId, kind: "QUANTITY_CHANGED", deltaQuantity: patch.quantity - tt.quantity, actorId: ctx.userId },
      });
    }
    if (published && logs.length) {
      const batchId = randomBytes(8).toString("hex");
      await tx.eventChange.createMany({
        data: logs.map((l) => ({ eventId, organizationId: ctx.organizationId, actorId: ctx.userId, batchId, field: l.field, oldValue: l.oldValue, newValue: l.newValue })),
      });
    }
    await tx.auditLog.create({ data: { organizationId: ctx.organizationId, actorId: ctx.userId, action: "ticket_type.update", entityType: "TicketType", entityId: typeId, metadata: { keys: Object.keys(data) } } });
    return { changed: 1 as const, published, lines: logs.map((l) => l.line), name: ev.name, slug: ev.slug };
  });
  if (out.changed && out.published && out.lines.length) await notifyAttendees(eventId, out.name, out.slug, out.lines, baseUrl);
}

// Every change to a published event emails the people who registered (one email per saved change).
async function notifyAttendees(eventId: string, eventName: string, slug: string, lines: string[], baseUrl: string) {
  const people = await db.attendee.findMany({
    where: {
      email: { not: null },
      registrations: { some: { eventId, status: { in: ["PENDING_APPROVAL", "APPROVED", "AWAITING_PAYMENT", "CONFIRMED"] } } },
    },
    select: { email: true },
  });
  const url = `${baseUrl}/e/${slug}`;
  for (let i = 0; i < people.length; i += 25) {
    await Promise.allSettled(people.slice(i, i + 25).map((p) => sendMail(eventChangedMail(p.email!, eventName, lines, url))));
  }
}

