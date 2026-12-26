// The gate scanner's brain. No React, no camera: just the rules for checking people in, working offline,
// remembering scans across restarts, and reconciling with the server. Tested without a browser.

export type Verdict = "VALID" | "DUPLICATE" | "INVALID" | "WRONG_EVENT" | "REJECTED";
// h = hash of the QR credential, c = printed code, n = name, y = ticket type, s = V valid / C checked in / X void
export type RosterEntry = { h: string; c: string; n: string; y: string; s: "V" | "C" | "X"; a?: string };
export type Shown = {
  id: string;
  result: Verdict | "ERROR";
  name?: string; type?: string; code?: string; at?: string;
  state: "confirmed" | "pending" | "changed"; // server-confirmed / saved on this phone only / server disagreed after sync
  message?: string;
};
export type QueuedScan = {
  clientScanId: string; kind: "hash" | "code"; value: string; scannedAt: string;
  local: Verdict; name?: string; type?: string; code?: string;
};
export type Attention = { clientScanId: string; name?: string; type?: string; was: string; now: string; at?: string };
export type ServerOutcome = {
  clientScanId: string; result: Verdict; reason?: string; name?: string; type?: string; code?: string;
  checkedInAt?: string; timeAdjusted?: boolean;
};
export type TicketReview = {
  result: Verdict | "ERROR";
  name?: string;
  type?: string;
  code?: string;
  eventName?: string;
  checkedInAt?: string;
  message?: string;
  source: "server" | "offline";
};
export type EventOpt = { id: string; name: string; city: string; startsAt: string; timezone?: string };

export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  set(key: string, value: unknown): Promise<void>;
  del(key: string): Promise<void>;
  keys(prefix: string): Promise<string[]>;
}
export type Deps = {
  fetch: typeof fetch;
  storage: KV;
  sha256: (s: string) => Promise<string>;
  uid: () => string;
  deviceId: string;
  userId: string;
  now?: () => number;
  onChange?: () => void;
};

type StoredRoster = { entries: RosterEntry[]; fetchedAt: number; expiresAt: number };
const JSON_HEADERS = { "Content-Type": "application/json" };
const REASONS: Record<string, string> = {
  ID_REUSED: "This scan ID was already used for a different scan.",
  EVENT_NOT_FOUND: "That event was not found for your organization.",
};

export class ScannerEngine {
  entries: RosterEntry[] = [];
  rosterAt = 0;
  rosterExpired = false;
  queue: QueuedScan[] = [];
  attention: Attention[] = [];
  recent: Shown[] = [];
  online = true;
  authLost = false;
  lastSyncAt = 0;

  private byHash = new Map<string, RosterEntry>();
  private byCode = new Map<string, RosterEntry>();
  private busy = false;
  private syncing = false;
  private last = { value: "", at: 0 };

  private d: Deps;
  readonly eventId: string;
  constructor(d: Deps, eventId: string) {
    this.d = d;
    this.eventId = eventId;
  }

  private now() { return this.d.now ? this.d.now() : Date.now(); }
  private changed() { this.d.onChange?.(); }
  private rKey() { return `roster:${this.eventId}`; }
  private qKey() { return `queue:${this.d.userId}:${this.eventId}`; }
  private aKey() { return `attention:${this.d.userId}:${this.eventId}`; }

  get checkedIn() { return this.entries.filter((e) => e.s === "C").length; }
  get shown() { return this.recent[0] ?? null; }

  // ---- lifecycle ----------------------------------------------------------

  // Restores everything from the phone's storage. This is what makes closing and reopening safe.
  async load() {
    const stored = await this.d.storage.get<StoredRoster>(this.rKey());
    if (stored && stored.expiresAt > this.now()) {
      this.setRoster(stored.entries, stored.fetchedAt);
    } else if (stored) {
      // Guest lists are personal data: an old one is deleted, not kept
      await this.d.storage.del(this.rKey());
      this.rosterExpired = true;
    }
    this.queue = (await this.d.storage.get<QueuedScan[]>(this.qKey())) ?? [];
    this.attention = (await this.d.storage.get<Attention[]>(this.aKey())) ?? [];
    this.changed();
  }

  // Deletes every saved guest list and event list (used at logout). Unsynced scans are kept.
  static async clearAll(storage: KV) {
    for (const prefix of ["roster:", "events:"]) {
      for (const key of await storage.keys(prefix)) await storage.del(key);
    }
  }

  setOnline(value: boolean) {
    this.online = value;
    this.changed();
  }

  // ---- guest list ---------------------------------------------------------

  private setRoster(entries: RosterEntry[], fetchedAt: number) {
    this.entries = entries;
    this.rosterAt = fetchedAt;
    this.rosterExpired = false;
    this.byHash = new Map(entries.map((e) => [e.h, e]));
    this.byCode = new Map(entries.map((e) => [e.c, e]));
  }

  private find(kind: "hash" | "code", value: string) {
    return (kind === "hash" ? this.byHash : this.byCode).get(value);
  }

  async review(raw: string): Promise<TicketReview> {
    const text = raw.trim();

    if (!text || text.length > 200) {
      return {
        result: "ERROR",
        message: "Invalid ticket input.",
        source: "server",
      };
    }

    const isCode = /^tkt-/i.test(text);
    const kind = isCode ? "code" : "hash";

    let value: string;

    try {
      value = isCode
        ? text.toUpperCase()
        : await this.d.sha256(text);
    } catch {
      return {
        result: "ERROR",
        message: "Ticket review requires a secure connection.",
        source: "server",
      };
    }

    if (this.online) {
      try {
        const res = await this.timedFetch("/api/scan/review", {
          method: "POST",
          headers: JSON_HEADERS,
          body: JSON.stringify({
            eventId: this.eventId,
            kind,
            value,
          }),
        });

        if (res.status === 401) {
          this.authLost = true;
          this.changed();

          return {
            result: "ERROR",
            message: "Your session has expired. Log in again.",
            source: "server",
          };
        }

        if (res.ok) {
          const data = await res.json();

          return {
            ...data,
            source: "server",
          } as TicketReview;
        }

        return {
          result: "ERROR",
          message: "Unable to verify this ticket.",
          source: "server",
        };
      } catch {
        this.online = false;
        this.changed();
      }
    }

    const entry = this.find(kind, value);

    if (!entry || entry.s === "X") {
      return {
        result: "INVALID",
        message: "Ticket not found in the saved offline guest list.",
        source: "offline",
      };
    }

    if (entry.s === "C") {
      return {
        result: "DUPLICATE",
        name: entry.n,
        type: entry.y,
        code: entry.c,
        checkedInAt: entry.a,
        message: "This ticket is already checked in.",
        source: "offline",
      };
    }

    return {
      result: "VALID",
      name: entry.n,
      type: entry.y,
      code: entry.c,
      source: "offline",
      message: "Verified against the saved offline guest list. Confirmation will be provisional until synchronization.",
    };
  }
  private async saveRoster() {
    await this.d.storage.set(this.rKey(), {
      entries: this.entries,
      fetchedAt: this.rosterAt,
      expiresAt: this.rosterExpiresAt,
    } satisfies StoredRoster);
  }
  private rosterExpiresAt = 0;

  async refreshRoster() {
    try {
      const res = await this.timedFetch(`/api/scan/roster?eventId=${encodeURIComponent(this.eventId)}`, { cache: "no-store" });
      if (res.status === 401) { this.authLost = true; this.changed(); return; }
      if (!res.ok) return;
      const data = (await res.json()) as { expiresAt: string; tickets: RosterEntry[] };
      this.rosterExpiresAt = new Date(data.expiresAt).getTime();
      this.setRoster(data.tickets, this.now());
      // keep check-ins made on this phone that the server has not heard about yet
      for (const q of this.queue) {
        const e = this.find(q.kind, q.value);
        if (e && e.s === "V" && q.local === "VALID") { e.s = "C"; e.a = q.scannedAt; }
      }
      this.online = true;
      this.authLost = false;
      await this.saveRoster();
      this.changed();
    } catch {
      this.online = false;
      this.changed();
    }
  }

  search(query: string) {
    const q = query.trim().toLowerCase();
    return q.length < 2 ? [] : this.entries.filter((e) => e.n.toLowerCase().includes(q)).slice(0, 8);
  }

  // ---- scanning -----------------------------------------------------------

  // `raw` is what the camera read or what the staff member typed.
  async scan(raw: string, opts: { manual?: boolean } = {}): Promise<Shown | null> {
    const text = raw.trim();
    if (!text || text.length > 200 || this.busy) return null;
    if (!opts.manual && this.last.value === text && this.now() - this.last.at < 3000) return null;
    this.last = { value: text, at: this.now() };
    this.busy = true;
    try {
      const isCode = /^tkt-/i.test(text);
      const kind = isCode ? "code" : "hash";
      let value: string;
      try {
        // The phone sends a hash of the QR content, so the credential itself never leaves the phone
        value = isCode ? text.toUpperCase() : await this.d.sha256(text);
      } catch {
        return this.show({ id: this.d.uid(), result: "ERROR", state: "confirmed", message: "Scanning needs a secure (https) connection." });
      }
      const id = this.d.uid();
      const shown = (await this.scanOnline(id, kind, value)) ?? (await this.scanOffline(id, kind, value));
      return this.show(shown);
    } finally {
      this.busy = false;
    }
  }

  private show(s: Shown) {
    this.recent = [s, ...this.recent].slice(0, 8);
    this.changed();
    return s;
  }

  private fromServer(id: string, r: ServerOutcome, state: Shown["state"]): Shown {
    return {
      id, result: r.result, name: r.name, type: r.type, code: r.code, at: r.checkedInAt, state,
      message: r.reason ? REASONS[r.reason] ?? r.reason : undefined,
    };
  }

  private async scanOnline(id: string, kind: "hash" | "code", value: string): Promise<Shown | null> {
    if (!this.online) return null;
    try {
      const res = await this.timedFetch("/api/scan", {
        method: "POST", headers: JSON_HEADERS,
        body: JSON.stringify({ eventId: this.eventId, clientScanId: id, kind, value, deviceId: this.d.deviceId }),
      });
      if (res.status === 401) { this.authLost = true; return null; }
      if (!res.ok) return null;
      const r = (await res.json()) as ServerOutcome;
      this.authLost = false;
      const entry = this.find(kind, value);
      if (entry && (r.result === "VALID" || (r.result === "DUPLICATE" && entry.s === "V"))) {
        entry.s = "C"; entry.a = r.checkedInAt;
        await this.saveRoster();
      }
      return this.fromServer(id, r, "confirmed");
    } catch {
      this.online = false;
      return null;
    }
  }

  // No connection: decide from the saved guest list and queue the scan. The result is provisional.
  private async scanOffline(id: string, kind: "hash" | "code", value: string): Promise<Shown> {
    if (this.entries.length === 0) {
      return {
        id, result: "ERROR", state: "confirmed",
        message: this.rosterExpired
          ? "The saved guest list has expired. Connect to download it again."
          : "No connection and no saved guest list. Connect once to download it.",
      };
    }
    const e = this.find(kind, value);
    const at = new Date(this.now()).toISOString();
    let local: Verdict;
    let shown: Shown;
    if (!e || e.s === "X") {
      local = "INVALID";
      shown = { id, result: "INVALID", state: "pending", message: "Not on this phone's guest list. It may be a recent registration: check again when you are online." };
    } else if (e.s === "C") {
      local = "DUPLICATE";
      shown = { id, result: "DUPLICATE", name: e.n, type: e.y, code: e.c, at: e.a, state: "pending" };
    } else {
      local = "VALID";
      e.s = "C"; e.a = at;
      await this.saveRoster();
      shown = { id, result: "VALID", name: e.n, type: e.y, code: e.c, at, state: "pending" };
    }
    this.queue.push({ clientScanId: id, kind, value, scannedAt: at, local, name: e?.n, type: e?.y, code: e?.c });
    await this.d.storage.set(this.qKey(), this.queue);
    return shown;
  }

  // ---- reconciliation -----------------------------------------------------

  private async timedFetch(url: string, init: RequestInit = {}, ms = 5000) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      return await this.d.fetch(url, { ...init, signal: ctl.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private settle(id: string, state: "confirmed" | "changed", r: ServerOutcome) {
    this.recent = this.recent.map((s) =>
      s.id !== id ? s : {
        ...s, state, result: r.result,
        name: r.name ?? s.name, type: r.type ?? s.type, code: r.code ?? s.code, at: r.checkedInAt ?? s.at,
        message: r.reason ? REASONS[r.reason] ?? r.reason : s.message,
      },
    );
  }

  // Sends queued scans. Every one comes back with a verdict, which is compared with what this phone showed.
  async sync() {
    if (this.syncing || this.queue.length === 0) return;
    this.syncing = true;
    let progressed = false;
    try {
      while (this.queue.length > 0) {
        const batch = this.queue.slice(0, 100);
        let res: Response;
        try {
          res = await this.timedFetch("/api/scan/sync", {
            method: "POST", headers: JSON_HEADERS,
            body: JSON.stringify({
              eventId: this.eventId, deviceId: this.d.deviceId,
              scans: batch.map((q) => ({ clientScanId: q.clientScanId, kind: q.kind, value: q.value, scannedAt: q.scannedAt })),
            }),
          });
        } catch {
          this.online = false;
          break;
        }
        if (res.status === 401) { this.authLost = true; break; } // scans stay queued
        if (!res.ok) break;
        const data = (await res.json()) as { results: ServerOutcome[] };
        this.online = true;
        this.authLost = false;
        const answers = new Map(data.results.map((r) => [r.clientScanId, r]));
        const done = new Set<string>();
        for (const item of batch) {
          const r = answers.get(item.clientScanId);
          if (!r) continue; // unanswered: stays queued
          done.add(item.clientScanId);
          const differs = r.result !== item.local;
          if (differs) {
            this.attention.push({
              clientScanId: item.clientScanId, name: item.name ?? r.name, type: item.type ?? r.type,
              was: item.local, now: r.result, at: r.checkedInAt,
            });
          }
          this.settle(item.clientScanId, differs ? "changed" : "confirmed", r);
        }
        if (done.size === 0) break;
        progressed = true;
        this.queue = this.queue.filter((q) => !done.has(q.clientScanId));
        await this.d.storage.set(this.qKey(), this.queue);
        await this.d.storage.set(this.aKey(), this.attention);
      }
      if (progressed) this.lastSyncAt = this.now();
    } finally {
      this.syncing = false;
      this.changed();
    }
    if (progressed) await this.refreshRoster(); // take the server's version as the truth
  }

  async dismissAttention() {
    this.attention = [];
    await this.d.storage.set(this.aKey(), []);
    this.changed();
  }

  // Is the server reachable? If so, catch up.
  async probe() {
    try {
      const res = await this.timedFetch("/api/health", { cache: "no-store" }, 4000);
      this.online = res.ok;
    } catch {
      this.online = false;
    }
    this.changed();
    if (this.online) {
      await this.sync();
      await this.refreshRoster();
    }
  }

  // Called on a timer
  async maintain() {
    if (!this.online) await this.probe();
    else await this.sync();
  }
}

// ---- event list (works offline from the last copy) --------------------------

export type EventsResult =
  | { kind: "ok"; userId: string; events: EventOpt[]; fromCache: boolean }
  | { kind: "login" }
  | { kind: "empty-offline" };

export async function loadEvents(d: { fetch: typeof fetch; storage: KV }): Promise<EventsResult> {
  try {
    const res = await d.fetch("/api/scan/events", { cache: "no-store" });
    if (res.status === 401) return { kind: "login" };
    if (res.ok) {
      const data = (await res.json()) as { userId: string; events: EventOpt[] };
      await d.storage.set("events:last", data);
      return { kind: "ok", ...data, fromCache: false };
    }
  } catch {
    // offline: fall through to the saved copy
  }
  const cached = await d.storage.get<{ userId: string; events: EventOpt[] }>("events:last");
  return cached ? { kind: "ok", ...cached, fromCache: true } : { kind: "empty-offline" };
}

