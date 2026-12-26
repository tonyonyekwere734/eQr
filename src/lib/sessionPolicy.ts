// Approved rule: seven consecutive days without activity logs a person out automatically.
export const INACTIVITY_MS = 7 * 24 * 60 * 60 * 1000;
// Activity is recorded at most this often, so ordinary page views do not write to the database every time.
export const TOUCH_EVERY_MS = 5 * 60 * 1000;

export type SessionState = "active" | "revoked" | "inactive";

export function sessionState(s: { lastSeenAt: Date; revokedAt: Date | null }, now = new Date()): SessionState {
  if (s.revokedAt) return "revoked";
  if (now.getTime() - s.lastSeenAt.getTime() > INACTIVITY_MS) return "inactive";
  return "active";
}

export const shouldTouch = (lastSeenAt: Date, now = new Date()) => now.getTime() - lastSeenAt.getTime() >= TOUCH_EVERY_MS;
export const nextExpiry = (now = new Date()) => new Date(now.getTime() + INACTIVITY_MS);
