"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Org = { id: string; name: string; role: string };
const ROLES: Record<string, string> = { OWNER: "Owner", MANAGER: "Manager", GATE_STAFF: "Gate staff" };

export default function OrganizationSwitcher({ organizations, activeId }: { organizations: Org[]; activeId: string | null }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function go(url: string, body: unknown) {
    setBusy(true);
    setError("");
    const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) {
      router.push("/dashboard");
      router.refresh();
      return;
    }
    const data = await res.json().catch(() => ({}));
    setError(data.error ?? "Something went wrong. Try again.");
    setBusy(false);
  }

  return (
    <div className="stack">
      <h1 className="d">Your organizations</h1>
      <p className="muted small">Choose which organization you are working for. Everything you see and change belongs to it.</p>

      {organizations.map((o) => (
        <div key={o.id} className="card sm row">
          <div>
            <b>{o.name}</b>
            <div className="muted small">{ROLES[o.role] ?? o.role}{o.id === activeId ? " · current" : ""}</div>
          </div>
          <button type="button" className={o.id === activeId ? "btn ghost sm-btn" : "btn sm-btn"} disabled={busy}
                  onClick={() => go("/api/session/organization", { organizationId: o.id })}>
            {o.id === activeId ? "Open" : "Switch"}
          </button>
        </div>
      ))}

      <form className="card sm stack" onSubmit={(e) => { e.preventDefault(); void go("/api/organizations", { name }); }}>
        <b>Create another organization</b>
        <label className="field">Name
          <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={80} />
        </label>
        <p className="error" role="alert" aria-live="polite">{error}</p>
        <button className="btn" disabled={busy || name.trim().length < 2}>Create and switch</button>
      </form>
    </div>
  );
}
