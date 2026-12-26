"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import CopyLink from "@/components/CopyLink";

type LinkRow = {
  id: string; label: string; code: string; active: boolean; forceApproval: boolean;
  maxUses: number | null; uses: number; expiresAt: string | null;
};

export default function InviteManager({ eventId, links }: { eventId: string; links: LinkRow[] }) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [maxUses, setMaxUses] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [forceApproval, setForceApproval] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch(`/api/events/${eventId}/invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label,
        maxUses: maxUses ? Number(maxUses) : undefined,
        expiresAt: expiresAt || undefined,
        forceApproval,
      }),
    });
    if (res.ok) {
      setLabel(""); setMaxUses(""); setExpiresAt(""); setForceApproval(false);
      router.refresh();
    } else {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Could not create the link.");
    }
    setBusy(false);
  }

  async function toggle(l: LinkRow) {
    await fetch(`/api/invites/${l.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ active: !l.active }),
    });
    router.refresh();
  }

  return (
    <div className="stack">
      {links.map((l) => (
        <div key={l.id} className="card sm stack">
          <div className="row">
            <div>
              <b>{l.label}</b>
              <div className="muted small">
                {l.uses}{l.maxUses ? ` / ${l.maxUses}` : ""} registered{l.forceApproval ? " · needs approval" : ""}
                {l.expiresAt ? ` · expires ${l.expiresAt}` : ""}
              </div>
            </div>
            <span className={l.active ? "chip ok" : "chip warn"}>{l.active ? "Active" : "Paused"}</span>
          </div>
          <div className="pair">
            <CopyLink path={`/i/${l.code}`} />
            <button type="button" className="btn ghost sm-btn" onClick={() => toggle(l)}>{l.active ? "Pause" : "Resume"}</button>
          </div>
        </div>
      ))}

      <form className="card sm stack" onSubmit={create}>
        <b>New invite link</b>
        <label className="field">Name (who it is for)
          <input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={60} required minLength={2} placeholder="Artist fans, VIP guests, Press" />
        </label>
        <div className="pair">
          <label className="field">Limit (optional)
            <input type="number" inputMode="numeric" min={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="No limit" />
          </label>
          <label className="field">Expires (optional)
            <input type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={forceApproval} onChange={(e) => setForceApproval(e.target.checked)} />
          <span>Everyone using this link needs my approval</span>
        </label>
        <p className="error" role="alert" aria-live="polite">{error}</p>
        <button className="btn" disabled={busy}>{busy ? "Creating…" : "Create link"}</button>
      </form>
    </div>
  );
}
