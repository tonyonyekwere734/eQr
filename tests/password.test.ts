import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { passwordProblems, passwordIsValid } from "@/lib/password";

describe("password policy (8+ characters with upper, lower, number and symbol)", () => {
  it("accepts a password that meets every rule", () => {
    assert.deepEqual(passwordProblems("Lagos#2027"), []);
    assert.ok(passwordIsValid("Abcdef1!"));
  });
  it("reports each missing rule", () => {
    assert.deepEqual(passwordProblems("Ab1!"), ["short"]);
    assert.deepEqual(passwordProblems("lagos#2027"), ["upper"]);
    assert.deepEqual(passwordProblems("LAGOS#2027"), ["lower"]);
    assert.deepEqual(passwordProblems("Lagos#Event"), ["number"]);
    assert.deepEqual(passwordProblems("Lagos2027x"), ["symbol"]);
  });
  it("spaces do not count as symbols", () => {
    assert.deepEqual(passwordProblems("Lagos 2027x"), ["symbol"]);
  });
  it("rejects passwords longer than bcrypt can use (72 bytes)", () => {
    assert.ok(passwordProblems("Aa1!" + "x".repeat(69)).includes("long"));
    assert.deepEqual(passwordProblems("Aa1!" + "x".repeat(68)), []);
  });
  it("counts characters, not bytes, for the minimum", () => {
    assert.deepEqual(passwordProblems("Àb1!çdéf"), []);
  });
});
