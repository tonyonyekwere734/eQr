// The approved rules for events, before and after publication. Pure functions, so they can be tested without a database.
export type TicketSalesState = "OPEN" | "PAUSED" | "CLOSED";

export type EventFields = {
  name: string; description: string | null; city: string; venue: string;
  startsAt: Date; doorsAt: Date | null; timezone: string; capacity: number; coverImageUrl: string | null;
};
export const EVENT_FIELD_LABELS: Record<keyof EventFields, string> = {
  name: "Name", description: "Description", city: "City", venue: "Venue", startsAt: "Start time",
  doorsAt: "Doors open", timezone: "Time zone", capacity: "Capacity", coverImageUrl: "Cover photo",
};

// What must be filled in before Publish works: name, date, place and at least one ticket category
export function publishBlockers(e: { name: string; startsAt: Date | null; venue: string; city: string }, ticketTypeCount: number): string[] {
  const out: string[] = [];
  if (!e.name.trim()) out.push("Give the event a name.");
  if (!e.startsAt) out.push("Set the date and time.");
  if (!e.venue.trim() || !e.city.trim()) out.push("Say where it takes place.");
  if (ticketTypeCount < 1) out.push("Add at least one ticket category.");
  return out;
}

const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : v ?? null);

export type FieldChange = { field: string; oldValue: unknown; newValue: unknown };

export function diffEvent(before: EventFields, after: EventFields): FieldChange[] {
  const out: FieldChange[] = [];
  for (const k of Object.keys(EVENT_FIELD_LABELS) as (keyof EventFields)[]) {
    if (norm(before[k]) !== norm(after[k])) out.push({ field: k, oldValue: norm(before[k]), newValue: norm(after[k]) });
  }
  return out;
}

// Overall capacity: a whole number, never below the tickets already issued, and never below the sum of the
// ticket categories (so a category can always keep its quantity).
export function validateCapacity(capacity: number, c: { issued: number; allocated: number }): string | null {
  if (!Number.isInteger(capacity) || capacity < 1) return "Capacity must be a whole number of at least 1.";
  if (capacity < c.issued) return `Capacity cannot be lower than the ${c.issued} tickets already issued.`;
  if (capacity < c.allocated) return `Capacity cannot be lower than the ${c.allocated} tickets set up across your categories.`;
  return null;
}

export function validateNewTicketType(t: { priceMinor: number; quantity: number }, c: { capacity: number; allocated: number }): string | null {
  if (!Number.isInteger(t.priceMinor) || t.priceMinor < 0) return "Enter a valid price.";
  if (!Number.isInteger(t.quantity) || t.quantity < 1) return "Quantity must be at least 1.";
  const left = c.capacity - c.allocated;
  if (t.quantity > left) return `Only ${Math.max(left, 0)} places are left in the event's capacity.`;
  return null;
}

export type TicketTypeNow = { priceMinor: number; quantity: number; sold: number; reserved: number; salesState: TicketSalesState };
export type TicketTypePatch = { priceMinor?: number; quantity?: number; salesState?: TicketSalesState };

// After publication: price is locked, quantity can only go up (within the remaining capacity), and the sales
// state can pause, reopen or close for good. Name and category never change. Before publication everything is open.
export function validateTicketTypeEdit(
  published: boolean, now: TicketTypeNow, patch: TicketTypePatch, c: { capacity: number; allocated: number },
): string | null {
  if (patch.priceMinor !== undefined && patch.priceMinor !== now.priceMinor) {
    if (published) return "Ticket prices cannot change after the event is published.";
    if (!Number.isInteger(patch.priceMinor) || patch.priceMinor < 0) return "Enter a valid price.";
  }
  if (patch.quantity !== undefined && patch.quantity !== now.quantity) {
    if (!Number.isInteger(patch.quantity) || patch.quantity < 1) return "Quantity must be at least 1.";
    if (published && patch.quantity < now.quantity) return "Ticket quantities cannot be lowered after the event is published.";
    if (patch.quantity < now.sold + now.reserved) return `${now.sold + now.reserved} tickets are already sold or held, so the quantity cannot go below that.`;
    const left = c.capacity - (c.allocated - now.quantity);
    if (patch.quantity > left) return `Only ${Math.max(left - now.quantity, 0)} more places are left in the event's capacity.`;
  }
  if (patch.salesState && patch.salesState !== now.salesState) {
    if (now.salesState === "CLOSED") return "Sales that were closed for good cannot be reopened.";
  }
  return null;
}

export const describeChange = (field: string, oldValue: unknown, newValue: unknown) =>
  `${field}: ${oldValue ?? "(empty)"} → ${newValue ?? "(empty)"}`;
