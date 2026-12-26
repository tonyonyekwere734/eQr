import { beforeEach, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { listTicketCategories, suggestTicketCategory } from "@/modules/tickets/categories";
import { makeMember, makeOrg, resetDb, ticketCategory } from "./helpers";

beforeEach(resetDb);

describe("suggesting a ticket type", () => {
  it("adds a pending type that only the suggesting organization can see and use", async () => {
    const org = await makeOrg();
    const other = await makeOrg("Other");
    const { ctx } = await makeMember(org.id);
    await ticketCategory("VIP");

    const r = await suggestTicketCategory(ctx, { name: "  Rooftop   Pass ", description: "Access to the rooftop" });
    expect(r).toMatchObject({ ok: true, existing: false, category: { name: "Rooftop Pass", mine: true, group: "Your suggestions" } });

    const row = await db.ticketCategory.findFirstOrThrow({ where: { name: "Rooftop Pass" } });
    expect(row.status).toBe("PENDING");
    expect(row.organizationId).toBe(org.id);

    expect((await listTicketCategories(org.id)).map((c) => c.name)).toEqual(expect.arrayContaining(["VIP", "Rooftop Pass"]));
    expect((await listTicketCategories(other.id)).map((c) => c.name)).toEqual(["VIP"]);
  });

  it("returns the existing type instead of making a copy", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    const vip = await ticketCategory("VIP");

    expect(await suggestTicketCategory(ctx, { name: "v.i.p" })).toMatchObject({ ok: true, existing: true, category: { id: vip.id } });
    const first = await suggestTicketCategory(ctx, { name: "Rooftop Pass" });
    const again = await suggestTicketCategory(ctx, { name: "ROOFTOP pass" });
    expect(first.ok && again.ok && again.existing && again.category.id === first.category.id).toBe(true);
    expect(await db.ticketCategory.count({ where: { name: "Rooftop Pass" } })).toBe(1);
  });

  it("lets two organizations each suggest the same new name", async () => {
    const a = await makeOrg("A");
    const b = await makeOrg("B");
    const { ctx: ca } = await makeMember(a.id);
    const { ctx: cb } = await makeMember(b.id);
    expect((await suggestTicketCategory(ca, { name: "Sunset Cruise" })).ok).toBe(true);
    expect((await suggestTicketCategory(cb, { name: "Sunset Cruise" })).ok).toBe(true);
    expect(await db.ticketCategory.count({ where: { name: "Sunset Cruise" } })).toBe(2);
  });

  it("refuses names that are not names", async () => {
    const org = await makeOrg();
    const { ctx } = await makeMember(org.id);
    expect(await suggestTicketCategory(ctx, { name: "x" })).toMatchObject({ ok: false, status: 400 });
    expect(await suggestTicketCategory(ctx, { name: "<b>hi</b>" })).toMatchObject({ ok: false, status: 400 });
    expect(await db.ticketCategory.count()).toBe(0);
  });
});
