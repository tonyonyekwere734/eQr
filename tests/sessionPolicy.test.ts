import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { INACTIVITY_MS, TOUCH_EVERY_MS, nextExpiry, sessionState, shouldTouch } from "@/lib/sessionPolicy";
import { uaLabel } from "@/lib/uaLabel";

const T0 = new Date("2026-12-19T10:00:00Z");
const ago = (ms: number) => new Date(T0.getTime() - ms);
const DAY = 24 * 60 * 60 * 1000;

describe("seven days of inactivity log a person out", () => {
  it("is active up to exactly seven days", () => {
    assert.equal(sessionState({ lastSeenAt: ago(6 * DAY), revokedAt: null }, T0), "active");
    assert.equal(sessionState({ lastSeenAt: ago(INACTIVITY_MS), revokedAt: null }, T0), "active");
  });
  it("is inactive after seven days", () => {
    assert.equal(sessionState({ lastSeenAt: ago(INACTIVITY_MS + 1000), revokedAt: null }, T0), "inactive");
  });
  it("a revoked session stays revoked however recent it is", () => {
    assert.equal(sessionState({ lastSeenAt: ago(1000), revokedAt: ago(500) }, T0), "revoked");
  });
  it("records activity only every few minutes", () => {
    assert.equal(shouldTouch(ago(TOUCH_EVERY_MS - 1000), T0), false);
    assert.equal(shouldTouch(ago(TOUCH_EVERY_MS), T0), true);
  });
  it("each active day moves the expiry forward by seven days", () => {
    assert.equal(nextExpiry(T0).getTime() - T0.getTime(), 7 * DAY);
  });
});

describe("device labels", () => {
  it("names common browsers and systems", () => {
    assert.equal(uaLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36"), "Chrome on Windows");
    assert.equal(uaLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1"), "Safari on iOS");
    assert.equal(uaLabel("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36"), "Chrome on Android");
    assert.equal(uaLabel("Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120.0 Safari/537.36 Edg/120.0"), "Edge on Windows");
    assert.equal(uaLabel(null), "Unknown device");
  });
});
