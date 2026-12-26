"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Tier = { id: string; name: string; description: string | null; priceLabel: string; free: boolean; remaining: number };

export default function RegisterForm({
  eventId, inviteCode, tiers, approval,
}: { eventId: string; inviteCode?: string; tiers: Tier[]; approval: boolean }) {
  const router = useRouter();
  const available = tiers.filter((t) => t.free && t.remaining > 0);
  const [tierId, setTierId] = useState(available[0]?.id ?? "");
  const [f, setF] = useState({ name: "", email: "", phone: "" });
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const res = await fetch("/api/public/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ eventId, ticketTypeId: tierId, inviteCode, ...f, consent }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.status === "CONFIRMED") {
      router.push(`/t/${data.token}`);
      return;
    }
    if (res.ok && data.status === "PENDING_APPROVAL") {
      setPending(true);
      return;
    }
    setError(data.error ?? "Something went wrong. Try again.");
    setBusy(false);
  }

  if (pending) {
    return (
      <div className="card notice">
        <h3>Request sent</h3>
        <p className="muted">The organizer will review your request. Keep your email handy.</p>
      </div>
    );
  }

  const label = (t: Tier) =>
    !t.free ? "Online payment coming soon" : t.remaining <= 0 ? "Sold out" : `${t.remaining} left`;

  return (
    <form className="stack" onSubmit={submit}>
      <h2 className="d">Tickets</h2>
      <div className="stack">
        {tiers.map((t) => {
          const disabled = !t.free || t.remaining <= 0;
          return (
            <label key={t.id} className={disabled ? "opt disabled" : "opt"}>
              <input type="radio" name="tier" disabled={disabled} checked={tierId === t.id} onChange={() => setTierId(t.id)} />
              <span className="dot" />
              <span><b>{t.name}</b>{t.description && <span className="muted small block">{t.description}</span>}<span className="muted small block">{label(t)}</span></span>
              <b className="price-tag">{t.priceLabel}</b>
            </label>
          );
        })}
      </div>

      {available.length === 0 ? (
        <p className="muted">There are no tickets you can get online right now.</p>
      ) : (
        <>
          <label className="field">Full name
            <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" required minLength={2} maxLength={80} />
          </label>
          <label className="field">Email
            <input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" required />
          </label>
          <label className="field">Phone (optional)
            <input type="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} autoComplete="tel" maxLength={20} />
          </label>
          <label className="check">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            <span>Send me suggestions for similar events. You can opt out anytime.</span>
          </label>
          <p className="error" role="alert" aria-live="polite">{error}</p>
          <button className="btn" disabled={busy || !tierId}>
            {busy ? "One moment…" : approval ? "Request to attend" : "Get my ticket"}
          </button>
        </>
      )}
    </form>
  );
}
