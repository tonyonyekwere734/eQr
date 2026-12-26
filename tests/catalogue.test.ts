import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { GROUP_ORDER, TICKET_CATALOGUE, fingerprint, normalizeCategoryName, slugify } from "@/lib/ticketCatalogue";

describe("the standard ticket list", () => {
  it("is a clean list: no duplicates, known groups, short descriptions", () => {
    assert.ok(TICKET_CATALOGUE.length >= 30);
    assert.equal(new Set(TICKET_CATALOGUE.map((t) => slugify(t.name))).size, TICKET_CATALOGUE.length, "duplicate slug");
    assert.equal(new Set(TICKET_CATALOGUE.map((t) => fingerprint(t.name))).size, TICKET_CATALOGUE.length, "duplicate name");
    for (const t of TICKET_CATALOGUE) {
      assert.ok((GROUP_ORDER as readonly string[]).includes(t.group), `${t.name}: unknown group`);
      assert.ok(t.description.length > 0 && t.description.length <= 60, `${t.name}: description length`);
      assert.equal(normalizeCategoryName(t.name).ok, true, `${t.name}: fails its own name rule`);
    }
  });

  it("has the ticket types every event expects", () => {
    const names = TICKET_CATALOGUE.map((t) => t.name);
    for (const n of ["Regular", "General Admission", "Early Bird", "VIP", "VVIP", "Student", "Table", "Complimentary", "Day Pass", "Donation"]) {
      assert.ok(names.includes(n), `missing ${n}`);
    }
  });
});

describe("suggesting a new ticket type", () => {
  it("cleans up the name", () => {
    assert.deepEqual(normalizeCategoryName("  Backstage   Tour  "), { ok: true, name: "Backstage Tour" });
    assert.deepEqual(normalizeCategoryName("Mum & Dad"), { ok: true, name: "Mum & Dad" });
  });

  it("refuses names that are too short, too long, or not names", () => {
    assert.equal(normalizeCategoryName("A").ok, false);
    assert.equal(normalizeCategoryName("x".repeat(41)).ok, false);
    assert.equal(normalizeCategoryName("<script>alert(1)</script>").ok, false);
    assert.equal(normalizeCategoryName("🔥🔥🔥").ok, false);
    assert.equal(normalizeCategoryName("--").ok, false);
  });

  it("sees different spellings as the same type", () => {
    assert.equal(fingerprint("V.I.P"), fingerprint("vip"));
    assert.equal(fingerprint("Early-Bird"), fingerprint("early bird"));
    assert.notEqual(fingerprint("VIP"), fingerprint("VVIP"));
  });
});
