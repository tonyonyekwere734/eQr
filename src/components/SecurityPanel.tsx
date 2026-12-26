"use client";

import { useCallback, useEffect, useState } from "react";

type Row = { id: string; device: string; lastActiveAt: string; current: boolean };
const fmt = (s: string) => new Date(s).toLocaleString();

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, error: (data.error as string | undefined) ?? "Something went wrong. Try again." };
}

export default function SecurityPanel({ email, phone, passwordHelp }: { email: string | null; phone: string | null; passwordHelp: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    const res = await fetch("/api/account/sessions");
    if (res.ok) setRows((await res.json()).sessions);
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function revoke(id: string) {
    await fetch(`/api/account/sessions/${id}`, { method: "DELETE" });
    await load();
  }
  async function revokeOthers() {
    await fetch("/api/account/sessions/revoke-others", { method: "POST" });
    await load();
  }
  async function submit(e: React.FormEvent<HTMLFormElement>, url: string, build: (f: FormData) => unknown, done: string) {
    e.preventDefault();
    const form = e.currentTarget;
    const r = await post(url, build(new FormData(form)));
    setMsg(r.ok ? done : r.error);
    if (r.ok) form.reset();
  }

  return (
    <div className="stack">
      <p className="error" role="alert" aria-live="polite">{msg}</p>

      <section className="card stack">
        <h2 className="d">Where you're signed in</h2>
        {rows.map((r) => (
          <div key={r.id} className="row">
            <div><b>{r.device}</b>{r.current ? " (this device)" : ""}<div className="muted small">Last active {fmt(r.lastActiveAt)}</div></div>
            {!r.current && <button className="btn ghost sm-btn" onClick={() => void revoke(r.id)}>Sign out</button>}
          </div>
        ))}
        {rows.length > 1 && <button className="btn ghost" onClick={() => void revokeOthers()}>Sign out all other devices</button>}
      </section>

      <form className="card stack" onSubmit={(e) => submit(e, "/api/account/password",
        (f) => ({ currentPassword: f.get("current"), newPassword: f.get("next"), revokeOtherSessions: f.get("others") === "on" }), "Password changed.")}>
        <h2 className="d">Change password</h2>
        <label className="field">Current password<input name="current" type="password" autoComplete="current-password" required /></label>
        <label className="field">New password<input name="next" type="password" autoComplete="new-password" required minLength={8} /></label>
        <p className="muted small">{passwordHelp}</p>
        <label className="small"><input name="others" type="checkbox" /> Sign out my other devices</label>
        <button className="btn">Change password</button>
      </form>

      <form className="card stack" onSubmit={(e) => submit(e, "/api/account/contact",
        (f) => ({ password: f.get("password"), email: String(f.get("email") ?? "").trim() || null, phone: String(f.get("phone") ?? "").trim() || null }), "Contact details updated.")}>
        <h2 className="d">Email and phone</h2>
        <label className="field">Email<input name="email" type="email" defaultValue={email ?? ""} autoComplete="email" /></label>
        <label className="field">Phone<input name="phone" type="tel" defaultValue={phone ?? ""} autoComplete="tel" /></label>
        <label className="field">Your password, to confirm<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="btn">Save</button>
      </form>
    </div>
  );
}
