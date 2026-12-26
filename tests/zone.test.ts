import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { COMMON_TIMEZONES, isValidTimeZone, zonedLocalToUtc } from "@/lib/zone";

const utc = (local: string, tz: string) => zonedLocalToUtc(local, tz)?.toISOString();

describe("typed times become the right moment in the event's own zone", () => {
  it("handles zones with no daylight saving", () => {
    assert.equal(utc("2026-12-10T17:00", "Africa/Lagos"), "2026-12-10T16:00:00.000Z");
    assert.equal(utc("2026-12-10T17:00", "Africa/Accra"), "2026-12-10T17:00:00.000Z");
    assert.equal(utc("2026-12-10T17:00", "Africa/Nairobi"), "2026-12-10T14:00:00.000Z");
    assert.equal(utc("2026-12-10T17:00", "Asia/Kolkata"), "2026-12-10T11:30:00.000Z");
    assert.equal(utc("2026-12-10T00:00", "Africa/Lagos"), "2026-12-09T23:00:00.000Z"); // midnight is the day before in UTC
  });

  it("handles daylight saving", () => {
    assert.equal(utc("2026-12-10T17:00", "America/New_York"), "2026-12-10T22:00:00.000Z"); // winter, UTC-5
    assert.equal(utc("2026-07-01T17:00", "America/New_York"), "2026-07-01T21:00:00.000Z"); // summer, UTC-4
    assert.equal(utc("2026-07-01T17:00", "Europe/London"), "2026-07-01T16:00:00.000Z"); // BST
    assert.equal(utc("2026-12-10T17:00", "Australia/Sydney"), "2026-12-10T06:00:00.000Z"); // southern summer, UTC+11
  });

  it("handles the days the clocks change", () => {
    assert.equal(utc("2026-03-08T03:30", "America/New_York"), "2026-03-08T07:30:00.000Z"); // just after spring forward
    assert.equal(utc("2026-11-01T12:00", "America/New_York"), "2026-11-01T17:00:00.000Z"); // just after fall back
  });

  it("refuses nonsense", () => {
    assert.equal(zonedLocalToUtc("2026-12-10 17:00", "Africa/Lagos"), null);
    assert.equal(zonedLocalToUtc("2026-12-10T17:00", "Mars/Olympus"), null);
    assert.equal(zonedLocalToUtc("", "Africa/Lagos"), null);
  });

  it("offers only real zones, Lagos first", () => {
    assert.equal(COMMON_TIMEZONES[0].id, "Africa/Lagos");
    for (const z of COMMON_TIMEZONES) assert.ok(isValidTimeZone(z.id), z.id);
    assert.equal(new Set(COMMON_TIMEZONES.map((z) => z.id)).size, COMMON_TIMEZONES.length);
  });
});
