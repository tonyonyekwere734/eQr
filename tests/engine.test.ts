import { beforeEach, describe, it } from "vitest";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { ScannerEngine, loadEvents } from "@/lib/scanner/engine";
import { memoryKV } from "@/lib/scanner/storage";

// These tests run the real scanner engine against a pretend server. No browser, no database.

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const CRED_A = "TK1.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const CRED_B = "TK1.BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";

type T = { hash: string; code: string; name: string; type: string; status: "V" | "C" | "X"; at?: string };

function makeServer() {
  const s = {
    tickets: [
      { hash: sha(CRED_A), code: "TKT-AAAA-0001", name: "Ify", type: "Regular", status: "V" },
      { hash: sha(CRED_B), code: "TKT-AAAA-0002", name: "Chidi", type: "VIP", status: "V" },
    ] as T[],
    offline: false,
    expired: false,
    forced: new Map<string, string>(), // scan id -> verdict the server must give (simulates another gate winning)
    bodies: [] as string[],
    rosterLifetimeMs: 36 * 3_600_000,
  };
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  const verdict = (id: string, kind: string, value: string) => {
    const t = s.tickets.find((x) => (kind === "hash" ? x.hash === value : x.code === value));
    if (!t || t.status === "X") return { clientScanId: id, result: "INVALID" };
    const data = { name: t.name, type: t.type, code: t.code };
    const forced = s.forced.get(id);
    if (forced) {
      if (t.status === "V") { t.status = "C"; t.at = new Date().toISOString(); }
      return { clientScanId: id, result: forced, ...data, checkedInAt: t.at };
    }
    if (t.status === "C") return { clientScanId: id, result: "DUPLICATE", ...data, checkedInAt: t.at };
    t.status = "C"; t.at = new Date().toISOString();
    return { clientScanId: id, result: "VALID", ...data, checkedInAt: t.at };
  };
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (s.offline) throw new TypeError("network down");
    if (s.expired) return json({ error: "Please log in again." }, 401);
    const path = url.split("?")[0];
    if (init?.body) s.bodies.push(String(init.body));
    const body = init?.body ? JSON.parse(String(init.body)) : null;
    if (path === "/api/health") return json({ ok: true });
    if (path === "/api/scan/roster") {
      return json({
        generatedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + s.rosterLifetimeMs).toISOString(),
        tickets: s.tickets.map((t) => ({ h: t.hash, c: t.code, n: t.name, y: t.type, s: t.status, a: t.at })),
      });
    }
    if (path === "/api/scan") return json(verdict(body.clientScanId, body.kind, body.value));
    if (path === "/api/scan/sync") {
      return json({ results: body.scans.map((x: { clientScanId: string; kind: string; value: string }) => verdict(x.clientScanId, x.kind, x.value)) });
    }
    if (path === "/api/scan/events") return json({ userId: "user-1", events: [{ id: "evt-1", name: "Holy Ghost", city: "Ikeja", startsAt: new Date().toISOString() }] });
    return json({}, 404);
  }) as unknown as typeof fetch;
  return { s, fetchFn };
}

function boot(server: ReturnType<typeof makeServer>, storage = memoryKV()) {
  let n = 0;
  const engine = new ScannerEngine(
    { fetch: server.fetchFn, storage, sha256: async (x) => sha(x), uid: () => `uid-${String(++n).padStart(8, "0")}`, deviceId: "dev-1", userId: "user-1" },
    "evt-1",
  );
  return { engine, storage };
}

let server: ReturnType<typeof makeServer>;
beforeEach(() => { server = makeServer(); });

describe("online", () => {
  it("downloads the guest list and admits a ticket, confirmed by the server", async () => {
    const { engine } = boot(server);
    await engine.load();
    await engine.refreshRoster();
    assert.equal(engine.entries.length, 2);
    const r = await engine.scan(CRED_A);
    assert.equal(r?.result, "VALID");
    assert.equal(r?.state, "confirmed");
    assert.equal(engine.checkedIn, 1);
  });

  it("sends a hash of the QR, never the QR content itself", async () => {
    const { engine } = boot(server);
    await engine.load();
    await engine.scan(CRED_A);
    assert.ok(server.s.bodies.length > 0);
    for (const b of server.s.bodies) assert.ok(!b.includes("TK1."), "a request contained the raw credential");
    assert.ok(server.s.bodies.some((b) => b.includes(sha(CRED_A))));
  });

  it("ignores the same QR read twice in a row, but accepts a deliberate re-check", async () => {
    const { engine } = boot(server);
    await engine.load();
    assert.equal((await engine.scan(CRED_A))?.result, "VALID");
    assert.equal(await engine.scan(CRED_A), null); // the camera saw it again
    assert.equal((await engine.scan(CRED_A, { manual: true }))?.result, "DUPLICATE");
  });
});

describe("offline", () => {
  async function loaded() {
    const b = boot(server);
    await b.engine.load();
    await b.engine.refreshRoster();
    server.s.offline = true;
    return b;
  }

  it("decides from the saved list, marks the result as pending and queues the scan", async () => {
    const { engine } = await loaded();
    const r = await engine.scan(CRED_A);
    assert.equal(r?.result, "VALID");
    assert.equal(r?.state, "pending");
    assert.equal(engine.online, false);
    assert.equal(engine.queue.length, 1);
    assert.equal(engine.queue[0].local, "VALID");
    assert.equal(engine.queue[0].value, sha(CRED_A));
    // a second scan of the same ticket on this phone is a duplicate
    assert.equal((await engine.scan(CRED_A, { manual: true }))?.result, "DUPLICATE");
    assert.equal(engine.queue.length, 2);
  });

  it("accepts a typed code in any letter case", async () => {
    const { engine } = await loaded();
    const r = await engine.scan("tkt-aaaa-0002", { manual: true });
    assert.equal(r?.result, "VALID");
    assert.equal(engine.queue[0].kind, "code");
    assert.equal(engine.queue[0].value, "TKT-AAAA-0002");
  });

  it("explains an unknown QR and still queues it so the server records the attempt", async () => {
    const { engine } = await loaded();
    const r = await engine.scan("TK1.ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ");
    assert.equal(r?.result, "INVALID");
    assert.match(r?.message ?? "", /guest list/);
    assert.equal(engine.queue.length, 1);
  });

  it("survives closing and reopening the app with no signal", async () => {
    const { engine, storage } = await loaded();
    await engine.scan(CRED_A);
    // a brand new engine on the same storage = the app was closed and reopened offline
    const { engine: reopened } = boot(server, storage);
    await reopened.load();
    assert.equal(reopened.entries.length, 2);
    assert.equal(reopened.queue.length, 1);
    assert.equal(reopened.checkedIn, 1);
    assert.equal((await reopened.scan(CRED_A, { manual: true }))?.result, "DUPLICATE"); // it remembers who is already in
  });

  it("never stores a raw QR credential", async () => {
    const { engine, storage } = await loaded();
    await engine.scan(CRED_A);
    await engine.scan(CRED_B, { manual: true });
    assert.ok(!JSON.stringify(storage.dump()).includes("TK1."));
  });

  it("refuses to guess when there is no saved list", async () => {
    const { engine } = boot(server);
    server.s.offline = true;
    await engine.load();
    const r = await engine.scan(CRED_A);
    assert.equal(r?.result, "ERROR");
    assert.match(r?.message ?? "", /saved guest list/);
    assert.equal(engine.queue.length, 0);
  });

  it("deletes an expired guest list instead of using it", async () => {
    const storage = memoryKV();
    await storage.set("roster:evt-1", { entries: [], fetchedAt: Date.now() - 1000, expiresAt: Date.now() - 1 });
    const { engine } = boot(server, storage);
    server.s.offline = true;
    await engine.load();
    assert.equal(engine.entries.length, 0);
    assert.equal(engine.rosterExpired, true);
    assert.equal(await storage.get("roster:evt-1"), undefined);
    const r = await engine.scan(CRED_A);
    assert.match(r?.message ?? "", /expired/);
  });
});

describe("syncing", () => {
  async function offlineWithOneScan() {
    const b = boot(server);
    await b.engine.load();
    await b.engine.refreshRoster();
    server.s.offline = true;
    await b.engine.scan(CRED_A); // uid-00000001
    return b;
  }

  it("confirms scans the server agrees with", async () => {
    const { engine } = await offlineWithOneScan();
    server.s.offline = false;
    engine.setOnline(true);
    await engine.sync();
    assert.equal(engine.queue.length, 0);
    assert.equal(engine.attention.length, 0);
    assert.equal(engine.recent[0].state, "confirmed");
    assert.ok(engine.lastSyncAt > 0);
  });

  it("flags a scan the server saw differently: another gate admitted that ticket first", async () => {
    const { engine, storage } = await offlineWithOneScan();
    server.s.forced.set("uid-00000001", "DUPLICATE");
    server.s.offline = false;
    engine.setOnline(true);
    await engine.sync();

    assert.equal(engine.queue.length, 0);
    assert.equal(engine.attention.length, 1);
    assert.deepEqual([engine.attention[0].was, engine.attention[0].now, engine.attention[0].name], ["VALID", "DUPLICATE", "Ify"]);
    assert.equal(engine.recent[0].state, "changed");
    assert.equal(engine.recent[0].result, "DUPLICATE");
    // the warning survives a restart until someone dismisses it
    const { engine: reopened } = boot(server, storage);
    await reopened.load();
    assert.equal(reopened.attention.length, 1);
    await reopened.dismissAttention();
    const { engine: again } = boot(server, storage);
    await again.load();
    assert.equal(again.attention.length, 0);
  });

  it("keeps queued scans when the connection or the login fails, and sends them later", async () => {
    const { engine } = await offlineWithOneScan();
    await engine.sync(); // still offline
    assert.equal(engine.queue.length, 1);
    server.s.offline = false;
    server.s.expired = true;
    await engine.sync(); // logged out
    assert.equal(engine.queue.length, 1);
    assert.equal(engine.authLost, true);
    server.s.expired = false;
    await engine.sync();
    assert.equal(engine.queue.length, 0);
    assert.equal(engine.authLost, false);
  });

  it("never sends the same scan twice in one run", async () => {
    const { engine } = await offlineWithOneScan();
    server.s.offline = false;
    server.s.bodies.length = 0;
    engine.setOnline(true);
    await Promise.all([engine.sync(), engine.sync()]);
    const sends = server.s.bodies.filter((b) => b.includes('"scans"'));
    assert.equal(sends.length, 1);
  });

  it("probe() notices the connection is back, then syncs and refreshes the list", async () => {
    const { engine } = await offlineWithOneScan();
    assert.equal(engine.online, false);
    server.s.offline = false;
    await engine.probe();
    assert.equal(engine.online, true);
    assert.equal(engine.queue.length, 0);
  });
});

describe("login lost while scanning", () => {
  it("keeps working from the saved list and tells the user", async () => {
    const { engine } = boot(server);
    await engine.load();
    await engine.refreshRoster();
    server.s.expired = true;
    const r = await engine.scan(CRED_B);
    assert.equal(r?.result, "VALID");
    assert.equal(r?.state, "pending");
    assert.equal(engine.authLost, true);
    assert.equal(engine.queue.length, 1);
  });
});

describe("logout and the event list", () => {
  it("clearAll removes saved guest lists but keeps unsynced scans", async () => {
    const storage = memoryKV();
    const { engine } = boot(server, storage);
    await engine.load();
    await engine.refreshRoster();
    server.s.offline = true;
    await engine.scan(CRED_A);
    await loadEvents({ fetch: server.fetchFn, storage });
    await ScannerEngine.clearAll(storage);
    assert.deepEqual(await storage.keys("roster:"), []);
    assert.deepEqual(await storage.keys("events:"), []);
    assert.equal((await storage.keys("queue:")).length, 1);
  });

  it("loadEvents falls back to the last copy offline, and asks for login on 401", async () => {
    const storage = memoryKV();
    const online = await loadEvents({ fetch: server.fetchFn, storage });
    assert.equal(online.kind === "ok" && online.fromCache, false);

    server.s.offline = true;
    const cached = await loadEvents({ fetch: server.fetchFn, storage });
    assert.equal(cached.kind === "ok" && cached.fromCache, true);
    assert.equal(cached.kind === "ok" && cached.userId, "user-1");

    assert.equal((await loadEvents({ fetch: server.fetchFn, storage: memoryKV() })).kind, "empty-offline");

    server.s.offline = false;
    server.s.expired = true;
    assert.equal((await loadEvents({ fetch: server.fetchFn, storage })).kind, "login");
  });
});
