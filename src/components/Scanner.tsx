"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import jsQR from "jsqr";
import { ScannerEngine, loadEvents, type EventOpt, type Shown } from "@/lib/scanner/engine";
import { idbKV, memoryKV } from "@/lib/scanner/storage";

const storage = typeof indexedDB === "undefined" ? memoryKV() : idbKV();

const sha256 = async (s: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))), (b) => b.toString(16).padStart(2, "0")).join("");

function uid() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b); // works on plain http too, unlike crypto.randomUUID
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

function deviceId() {
  try {
    let id = localStorage.getItem("deviceId");
    if (!id) { id = uid(); localStorage.setItem("deviceId", id); }
    return id;
  } catch { return "unknown"; }
}

const clock = (t: number | string | undefined) =>
  t ? new Date(t).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Lagos" }) : "";

type Boot =
  | { s: "loading" }
  | { s: "login" }
  | { s: "offline-empty" }
  | { s: "ready"; userId: string; events: EventOpt[]; fromCache: boolean };

export default function Scanner() {
  const [boot, setBoot] = useState<Boot>({ s: "loading" });
  const [event, setEvent] = useState<EventOpt | null>(null);
  const [lastId, setLastId] = useState<string | null>(null);

  useEffect(() => {
    try { setLastId(localStorage.getItem("scanner:lastEvent")); } catch {}
    void loadEvents({ fetch: (u, i) => fetch(u, i), storage }).then((r) =>
      setBoot(r.kind === "ok" ? { s: "ready", userId: r.userId, events: r.events, fromCache: r.fromCache } : r.kind === "login" ? { s: "login" } : { s: "offline-empty" }),
    );
  }, []);

  if (event && boot.s === "ready") {
    return <Session key={event.id} event={event} userId={boot.userId} onExit={() => setEvent(null)} />;
  }

  const choose = (e: EventOpt) => {
    try { localStorage.setItem("scanner:lastEvent", e.id); } catch {}
    setEvent(e);
  };
  const events = boot.s === "ready" ? [...boot.events].sort((a, b) => (a.id === lastId ? -1 : b.id === lastId ? 1 : 0)) : [];

  return (
    <div className="scan">
      <div className="row">
        <Link href="/dashboard" className="iconbtn link-btn-round" aria-label="Back to home">â†</Link>
        <b className="d">Scanner</b>
        <span className="step-count" />
      </div>
      <h1 className="d">Which event are you scanning?</h1>

      {boot.s === "loading" && <p className="muted">Loadingâ€¦</p>}
      {boot.s === "login" && (
        <div className="card empty">
          <h3>Log in to scan</h3>
          <p className="muted">Your session has ended or you are not logged in.</p>
          <Link href="/login" className="btn">Log in</Link>
        </div>
      )}
      {boot.s === "offline-empty" && (
        <div className="card empty">
          <h3>You are offline</h3>
          <p className="muted">Nothing is saved on this phone yet. Open the scanner once with a connection, choose your event, and the guest list is saved for offline use.</p>
        </div>
      )}
      {boot.s === "ready" && boot.fromCache && <p className="notice-inline">You are offline. Showing the events saved on this phone.</p>}
      {boot.s === "ready" && events.length === 0 && (
        <div className="card empty">
          <h3>No published events</h3>
          <p className="muted">Publish an event first. Only published events can be scanned.</p>
        </div>
      )}
      {events.map((e) => (
        <button key={e.id} type="button" className="card event-card pick" onClick={() => choose(e)}>
          <b>{e.name}{e.id === lastId ? " Â· resume" : ""}</b>
          <span className="muted small">{e.city} Â· {new Date(e.startsAt).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: e.timezone ?? "Africa/Lagos" })}</span>
        </button>
      ))}
    </div>
  );
}

function describe(s: Shown) {
  const who = [s.name, s.type].filter(Boolean).join(" Â· ");
  const caption =
    s.state === "pending" ? "Saved on this phone. Not confirmed by the server yet."
    : s.state === "changed" ? "The server disagreed after syncing. See below."
    : s.result === "ERROR" ? "" : "Confirmed by the server.";
  switch (s.result) {
    case "VALID": return { cls: "res ok", title: "Valid Â· Let in", sub: who, caption };
    case "DUPLICATE": return { cls: "res bad", title: "Already used", sub: `${who}${s.at ? ` Â· in at ${clock(s.at)}` : ""}`, caption };
    case "WRONG_EVENT": return { cls: "res bad", title: "Wrong event", sub: "This ticket is for a different event.", caption };
    case "INVALID": return { cls: "res bad", title: "Not valid", sub: s.message ?? "This code is not a ticket for this event.", caption };
    case "REJECTED": return { cls: "res warn", title: "Scan rejected", sub: s.message ?? "", caption: "" };
    default: return { cls: "res warn", title: "Can't check", sub: s.message ?? "", caption: "" };
  }
}

function Session({ event, userId, onExit }: { event: EventOpt; userId: string; onExit: () => void }) {
  const [, setTick] = useState(0);
  const [engine] = useState(
    () => new ScannerEngine({ fetch: (u, i) => fetch(u, i), storage, sha256, uid, deviceId: deviceId(), userId, onChange: () => setTick((n) => n + 1) }, event.id),
  );
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [cam, setCam] = useState<"starting" | "ready" | "blocked" | "unsupported">("starting");
  const [manual, setManual] = useState("");
  const [query, setQuery] = useState("");
  const [swReady, setSwReady] = useState(false);
  const [pendingTicket, setPendingTicket] = useState<string | null>(null);
  const [checkingIn, setCheckingIn] = useState(false);
  const pendingRef = useRef<string | null>(null);

  function requestConfirmation(value: string) {
    const ticket = value.trim();
    if (!ticket || pendingRef.current) return;
    pendingRef.current = ticket;
    setPendingTicket(ticket);
  }

  async function confirmCheckIn() {
    if (!pendingTicket || checkingIn) return;

    setCheckingIn(true);
    try {
      const result = await engine.scan(pendingTicket);
      buzz(result);
      pendingRef.current = null;
      setPendingTicket(null);
    } catch (error) {
      console.error("Check-in failed:", error);
    } finally {
      setCheckingIn(false);
    }
  }

  function cancelCheckIn() {
    if (checkingIn) return;
    pendingRef.current = null;
    setPendingTicket(null);
  }

  const buzz = (s: Shown | null) => {
    try { if (s) navigator.vibrate?.(s.result === "VALID" ? 60 : [80, 60, 80]); } catch {}
  };

  // guest list, saved scans, connectivity
  useEffect(() => {
    engine.setOnline(navigator.onLine);
    void engine.load().then(() => engine.probe());
    const up = () => { engine.setOnline(true); void engine.probe(); };
    const down = () => engine.setOnline(false);
    window.addEventListener("online", up);
    window.addEventListener("offline", down);
    const timer = setInterval(() => void engine.maintain(), 15000);
    setSwReady(!!navigator.serviceWorker?.controller);
    return () => { window.removeEventListener("online", up); window.removeEventListener("offline", down); clearInterval(timer); };
  }, [engine]);

  // camera
  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | undefined;
    let cancelled = false;

    function tick() {
      const v = video.current, c = canvas.current;
      if (!v || !c || v.readyState < 2 || !v.videoWidth) return;
      const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w);
      c.width = w; c.height = h;
      const g = c.getContext("2d", { willReadFrequently: true });
      if (!g) return;
      g.drawImage(v, 0, 0, w, h);
      const img = g.getImageData(0, 0, w, h);
      const hit = jsQR(img.data, w, h, { inversionAttempts: "dontInvert" });
      if (hit?.data && !pendingRef.current) requestConfirmation(hit.data);
    }

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { setCam("unsupported"); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current!;
        v.srcObject = stream;
        await v.play();
        setCam("ready");
        timer = window.setInterval(tick, 150);
      } catch { setCam("blocked"); }
    }
    void start();
    return () => { cancelled = true; if (timer) clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [engine]);

  const shown = engine.shown;
  const panel = shown ? describe(shown) : null;
  const matches = engine.search(query);
  const total = engine.entries.length;

  return (
    <div className="scan">
      <div className="row">
        <button type="button" className="iconbtn" aria-label="Choose another event" onClick={onExit}>â†</button>
        <div className="scan-title"><b className="d">{event.name}</b><span className="muted small">{event.city}</span></div>
        <span className={engine.online ? "chip ok" : "chip warn"}>
          {engine.online ? (engine.queue.length ? `Syncing ${engine.queue.length}` : "Online") : `Offline${engine.queue.length ? ` Â· ${engine.queue.length} to sync` : ""}`}
        </span>
      </div>

      {engine.authLost && <p className="notice-inline">Your session ended. <Link href="/login">Log in again</Link> to sync scans. They are safe on this phone.</p>}

      <div className="viewfinder">
        <video ref={video} playsInline muted aria-label="Camera view" />
        <i className="corner tl" /><i className="corner tr" /><i className="corner bl" /><i className="corner br" />
      </div>
      <canvas ref={canvas} hidden />
      {cam === "unsupported" && <p className="notice-inline">The camera needs a secure (https) address. Use the code box below.</p>}
      {cam === "blocked" && <p className="notice-inline">The camera is blocked or unavailable. Allow camera access in your browser settings, or use the code box below.</p>}

      {pendingTicket && (
        <div className="card sm stack" role="dialog" aria-labelledby="confirm-checkin-title">
          <h3 id="confirm-checkin-title">Confirm attendee check-in</h3>
          <p className="muted small">
            A ticket has been detected. Verify the attendee and their ticket before allowing entry.
          </p>
          <p className="small">
            Ticket reference: {pendingTicket.length > 24
              ? `${pendingTicket.slice(0, 12)}...`
              : pendingTicket}
          </p>
          <button
            type="button"
            className="btn"
            onClick={() => void confirmCheckIn()}
            disabled={checkingIn}
          >
            {checkingIn ? "Processing..." : "Confirm Check-in"}
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={cancelCheckIn}
            disabled={checkingIn}
          >
            Cancel
          </button>
        </div>
      )}

      {panel && (
        <div className={panel.cls} role="status" aria-live="assertive">
          <b className="d">{panel.title}</b>
          <span>{panel.sub}</span>
          {panel.caption && <small className="res-note">{panel.caption}</small>}
        </div>
      )}

      {engine.attention.length > 0 && (
        <div className="card sm stack attention" role="alert">
          <b>{engine.attention.length} {engine.attention.length === 1 ? "scan changed" : "scans changed"} after syncing</b>
          {engine.attention.map((a) => (
            <div key={a.clientScanId} className="small">
              {a.name ?? "Unknown"}{a.type ? ` Â· ${a.type}` : ""}: this phone said {a.was.toLowerCase()}, the server says {a.now.toLowerCase()}{a.at ? ` (in at ${clock(a.at)})` : ""}.
            </div>
          ))}
          <button type="button" className="btn ghost sm-btn" onClick={() => void engine.dismissAttention()}>Got it</button>
        </div>
      )}

      <div className="pair">
        <div className="card sm"><span className="muted small">Checked in</span><b className="d count">{total ? `${engine.checkedIn} / ${total}` : "â€“"}</b></div>
        <button type="button" className="btn ghost" onClick={() => void engine.refreshRoster()}>Refresh list</button>
      </div>

      <div className="card sm stack ready">
        <b>Ready for the gate?</b>
        <div className="row small"><span className="muted">Guest list</span><b>{total ? `${total} tickets Â· ${clock(engine.rosterAt)}` : engine.rosterExpired ? "Expired" : "Not loaded"}</b></div>
        <div className="row small"><span className="muted">Camera</span><b>{cam === "ready" ? "Working" : cam === "starting" ? "Starting" : cam === "blocked" ? "Blocked" : "Not available"}</b></div>
        <div className="row small"><span className="muted">Sync</span><b>{engine.queue.length ? `${engine.queue.length} waiting` : engine.lastSyncAt ? `Up to date Â· ${clock(engine.lastSyncAt)}` : "Nothing to sync"}</b></div>
        <div className="row small"><span className="muted">Offline start</span><b>{swReady && total ? "Ready" : "Not ready"}</b></div>
      </div>

      <form className="stack" onSubmit={(e) => { e.preventDefault(); requestConfirmation(manual); setManual(""); }}>
        <label className="field">Type a ticket code
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="TKT-XXXX-XXXX" autoCapitalize="characters" autoComplete="off" />
        </label>
        <button className="btn ghost" disabled={!manual.trim()}>Check code</button>
      </form>

      <div className="stack">
        <label className="field">Find a guest by name
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Start typing a name" autoComplete="off" />
        </label>
        {total === 0 && query.trim().length >= 2 && <p className="muted small">The guest list is not loaded yet.</p>}
        {matches.map((m) => (
          <div key={m.h} className="card sm row">
            <div><b>{m.n}</b><div className="muted small">{m.y} Â· {m.c}</div></div>
            {m.s === "V"
              ? <button type="button" className="btn sm-btn" onClick={() => requestConfirmation(m.c)}>Review</button>
              : <span className={m.s === "C" ? "chip warn" : "chip bad"}>{m.s === "C" ? `In ${clock(m.a)}` : "Void"}</span>}
          </div>
        ))}
      </div>

      {engine.recent.length > 0 && (
        <div className="stack">
          <span className="lbl">Recent scans</span>
          {engine.recent.map((r) => (
            <div key={r.id} className="row recent">
              <span>{r.name ?? "Unknown code"}{r.type ? ` Â· ${r.type}` : ""}{r.state === "pending" ? " Â· pending sync" : r.state === "changed" ? " Â· changed" : ""}</span>
              <span className={r.result === "VALID" ? "ok-text" : "bad-text"}>
                {r.result === "VALID" ? "Valid" : r.result === "DUPLICATE" ? "Already used" : r.result === "WRONG_EVENT" ? "Wrong event" : r.result === "ERROR" || r.result === "REJECTED" ? "Not checked" : "Not valid"}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

