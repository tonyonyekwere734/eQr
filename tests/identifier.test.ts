import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { normalizeEmail, normalizePhone, parseIdentifier } from "@/lib/identifier";

describe("phone numbers", () => {
  it("turns every common Nigerian format into one form", () => {
    for (const raw of ["08031234567", "0803 123 4567", "+2348031234567", "2348031234567", "+234 (803) 123-4567", "002348031234567"]) {
      assert.equal(normalizePhone(raw), "+2348031234567", raw);
    }
  });
  it("rejects numbers that cannot be real", () => {
    for (const raw of ["0803123456", "080312345678", "01 234 5678", "abc", "+234 103 123 4567", ""]) {
      assert.equal(normalizePhone(raw), null, raw);
    }
  });
  it("accepts other countries only with a + prefix", () => {
    assert.equal(normalizePhone("+44 7911 123456"), "+447911123456");
    assert.equal(normalizePhone("07911123456"), "+2347911123456"); // reads as Nigerian, as 0[789]xxxxxxxxx
  });
});

describe("email addresses", () => {
  it("lowercases and trims", () => assert.equal(normalizeEmail("  Ada@Example.COM "), "ada@example.com"));
  it("rejects malformed addresses", () => {
    for (const raw of ["ada", "ada@", "@example.com", "ada@example", "a b@example.com"]) assert.equal(normalizeEmail(raw), null, raw);
  });
});

describe("sign-in identifier", () => {
  it("recognises email and phone", () => {
    assert.deepEqual(parseIdentifier("Ada@Example.com"), { kind: "email", value: "ada@example.com" });
    assert.deepEqual(parseIdentifier("0803 123 4567"), { kind: "phone", value: "+2348031234567" });
  });
  it("returns null for anything else", () => {
    assert.equal(parseIdentifier(""), null);
    assert.equal(parseIdentifier("hello"), null);
  });
});
