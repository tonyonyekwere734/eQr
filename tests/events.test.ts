import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { createEvent, type CreateEventInput } from "@/modules/events/createEvent";
import { suggestTicketCategory } from "@/modules/tickets/categories";
import { category, makeMember, makeOrg, resetDb, ticketCategory } from "./helpers";

beforeEach(resetDb);

async function base(): Promise<Omit<CreateEventInput, "format">> {
  const cat = await category();
  const ga = await ticketCategory("General Admission");
  return {
    categoryId: cat.id, name: "Lagos", city: "Lagos", venue: "Hall",
    startsAt: new Date(Date.now() + 86_400_000), doorsAt: null, timezone: "Africa/Lagos", capacity: 100, registrationMode: "OPEN",
    tickets: [{ categoryId: ga.id, priceMinor: 0, quantity: 50 }],
  };
}

describe("creating events", () => {
  it("creates a tour group on the fly and attaches the event to it", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const res = await createEvent(ctx, { ...(await base()), format: "TOUR", seriesName: "National Tour" });
    expect(res.ok).toBe(true);
    const ev = await db.event.findFirstOrThrow({ include: { series: true, ticketTypes: true } });
    expect(ev.series?.kind).toBe("TOUR");
    expect(ev.ticketTypes).toHaveLength(1);
    expect(ev.organizationId).toBe(org.id);
  });

  it("refuses to attach an event to a group of a different kind", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const fest = await db.series.create({ data: { organizationId: org.id, kind: "MULTI_DAY", name: "Fest" } });
    expect(await createEvent(ctx, { ...(await base()), format: "TOUR", seriesId: fest.id })).toMatchObject({ ok: false, code: "SERIES_KIND_MISMATCH" });
    expect(await db.event.count()).toBe(0);
  });

  it("refuses to use another organization's group", async () => {
    const org = await makeOrg();
    const other = await makeOrg("Other");
    const { ctx } = await makeMember(org.id);
    const theirs = await db.series.create({ data: { organizationId: other.id, kind: "TOUR", name: "Theirs" } });
    expect(await createEvent(ctx, { ...(await base()), format: "TOUR", seriesId: theirs.id })).toMatchObject({ ok: false, code: "SERIES_NOT_FOUND" });
  });

  it("refuses more tickets than capacity and doors after start", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const b = await base();
    expect(await createEvent(ctx, { ...b, format: "SINGLE", capacity: 10 })).toMatchObject({ ok: false, code: "OVER_CAPACITY" });
    expect(await createEvent(ctx, { ...b, format: "SINGLE", doorsAt: new Date(b.startsAt.getTime() + 3600_000) })).toMatchObject({ ok: false, code: "DOORS_AFTER_START" });
  });
});

describe("tickets come from the standard list", () => {
  it("copies the ticket's name from the list and links to it", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const b = await base();
    const vip = await ticketCategory("VIP");
    const res = await createEvent(ctx, {
      ...b, format: "SINGLE",
      tickets: [...b.tickets, { categoryId: vip.id, description: "Front section and a drink", priceMinor: 1_500_000, quantity: 20 }],
    });
    expect(res.ok).toBe(true);
    const types = await db.ticketType.findMany({ orderBy: { priceMinor: "asc" } });
    expect(types.map((t) => t.name)).toEqual(["General Admission", "VIP"]);
    expect(types[1].categoryId).toBe(vip.id);
    expect(types[1].description).toBe("Front section and a drink");
    // choosing VIP for an event never changes the shared definition
    expect((await db.ticketCategory.findUniqueOrThrow({ where: { id: vip.id } })).name).toBe("VIP");
  });

  it("refuses the same ticket type twice, and ids that are not on the list", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const b = await base();
    expect(await createEvent(ctx, { ...b, format: "SINGLE", tickets: [b.tickets[0], b.tickets[0]] })).toMatchObject({ ok: false, code: "DUPLICATE_TICKET_TYPE" });
    expect(await createEvent(ctx, { ...b, format: "SINGLE", tickets: [{ categoryId: "made-up", priceMinor: 0, quantity: 5 }] })).toMatchObject({ ok: false, code: "INVALID_TICKET_TYPE" });
    expect(await db.event.count()).toBe(0);
  });

  it("lets an organization use its own suggestion, but never another organization's", async () => {
    const org = await makeOrg();
    const other = await makeOrg("Other");
    const { ctx } = await makeMember(org.id);
    const { ctx: otherCtx } = await makeMember(other.id);
    const b = await base();

    const mine = await suggestTicketCategory(ctx, { name: "Rooftop Pass" });
    expect(mine.ok).toBe(true);
    const id = mine.ok ? mine.category.id : "";

    expect((await createEvent(ctx, { ...b, format: "SINGLE", tickets: [{ categoryId: id, priceMinor: 0, quantity: 10 }] })).ok).toBe(true);
    expect(await createEvent(otherCtx, { ...b, format: "SINGLE", tickets: [{ categoryId: id, priceMinor: 0, quantity: 10 }] })).toMatchObject({ ok: false, code: "INVALID_TICKET_TYPE" });
  });
});

describe("time zone and cover photo", () => {
  it("stores the event's time zone and an allowed cover", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const b = await base();
    const url = "https://abc.public.blob.vercel-storage.com/covers/1.jpg";
    const res = await createEvent(ctx, { ...b, format: "SINGLE", timezone: "America/New_York", coverImageUrl: url });
    expect(res.ok).toBe(true);
    const ev = await db.event.findFirstOrThrow();
    expect(ev.timezone).toBe("America/New_York");
    expect(ev.coverImageUrl).toBe(url);
  });

  it("refuses an unknown time zone and a cover from anywhere else", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const b = await base();
    expect(await createEvent(ctx, { ...b, format: "SINGLE", timezone: "Mars/Olympus" })).toMatchObject({ ok: false, code: "INVALID_TIMEZONE" });
    expect(await createEvent(ctx, { ...b, format: "SINGLE", coverImageUrl: "https://evil.example.com/a.jpg" })).toMatchObject({ ok: false, code: "INVALID_COVER" });
  });
});
