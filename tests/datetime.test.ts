import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { addDays, buildTime, describeTime, doorsLocal, from24, joinLocal, parseTime, to24 } from "@/lib/datetime";

describe("the time picker", () => {
  it("lets an organizer choose every minute of the day, whatever the clock says now", () => {
    const seen = new Set<string>();
    for (let h = 1; h <= 12; h++) {
      for (let m = 0; m < 60; m++) {
        for (const p of ["AM", "PM"]) {
          const t = buildTime(String(h), String(m).padStart(2, "0"), p);
          assert.match(t, /^\d{2}:\d{2}$/);
          seen.add(t);
        }
      }
    }
    assert.equal(seen.size, 24 * 60);
  });

  it("converts 12-hour and 24-hour times, including the 12 AM and 12 PM edges", () => {
    for (let h24 = 0; h24 < 24; h24++) {
      const { hour12, period } = from24(h24);
      assert.equal(to24(hour12, period), h24);
    }
    assert.equal(buildTime("12", "00", "AM"), "00:00");
    assert.equal(buildTime("12", "00", "PM"), "12:00");
    assert.equal(buildTime("7", "05", "PM"), "19:05");
    assert.equal(buildTime("1", "30", "AM"), "01:30");
  });

  it("returns nothing until all three parts are chosen", () => {
    assert.equal(buildTime("", "30", "PM"), "");
    assert.equal(buildTime("7", "", "PM"), "");
    assert.equal(buildTime("7", "30", ""), "");
    assert.equal(buildTime("13", "30", "PM"), "");
    assert.equal(buildTime("7", "75", "PM"), "");
  });

  it("reads a time back into the three parts, and describes it", () => {
    assert.deepEqual(parseTime("00:30"), { hour: "12", minute: "30", period: "AM" });
    assert.deepEqual(parseTime("19:05"), { hour: "7", minute: "05", period: "PM" });
    assert.deepEqual(parseTime(""), { hour: "", minute: "", period: "" });
    assert.equal(describeTime("19:05"), "7:05 PM");
    assert.equal(describeTime("12:00"), "12:00 PM");
  });
});

describe("dates and doors", () => {
  it("joins a date and a time only when both are there", () => {
    assert.equal(joinLocal("2026-12-10", "19:00"), "2026-12-10T19:00");
    assert.equal(joinLocal("2026-12-10", ""), "");
    assert.equal(joinLocal("", "19:00"), "");
  });

  it("adds days across month and year ends", () => {
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  });

  it("puts doors on the same day, or the evening before for an after-midnight start", () => {
    assert.equal(doorsLocal("2026-12-10T19:00", "17:30"), "2026-12-10T17:30");
    assert.equal(doorsLocal("2026-12-10T19:00", "19:00"), "2026-12-10T19:00");
    assert.equal(doorsLocal("2026-12-11T00:30", "22:00"), "2026-12-10T22:00");
    assert.equal(doorsLocal("2026-12-10T19:00", ""), "");
    assert.equal(doorsLocal("", "17:00"), "");
  });
});
