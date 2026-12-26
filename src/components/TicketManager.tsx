"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type T = { id: string; name: string; priceMinor: number; quantity: number; sold: number; reserved: number; salesState: string };
const STATE = { OPEN: "On sale", PAUSED: "Unavailable", CLOSED: "Closed for good" } as Record<string, string>;
const naira = (minor: number) => (minor / 100).toLocaleString("en-NG", { style: "currency", currency: "NGN" });

export default function TicketManager({ eventId, published, tickets, categories }: {
  eventId: string; published: boolean; tickets: T[]; categories: { id: string; name: string }[];
}) {
  const router = useRouter();
  const [msg, setMsg] = useState("");

  async function patch(typeId: string, body: unknown) {
    const res = await fetch(`/api/events/${eventId}/ticket-types/${typeId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setMsg(res.ok ? "" : (await res.json().catch(() => ({}))).error ?? "Something went wrong.");
    router.refresh();
  }
  async function add(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const res = await fetch(`/api/events/${eventId}/ticket-types`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ categoryId: f.get("category"), priceMinor: Math.round(Number(f.get("price") || 0) * 100), quantity: Number(f.get("quantity")) }),
    });
    setMsg(res.ok ? "" : (await res.json().catch(() => ({}))).error ?? "Something went wrong.");
    if (res.ok) e.currentTarget.reset();
    router.refresh();
  }

  return (
    <div className="stack">
      <p className="error" role="alert" aria-live="polite">{msg}</p>
      {tickets.map((t) => (
        <div key={t.id} className="card sm stack">
          <div className="row">
            <div><b>{t.name}</b><div className="muted small">{t.sold} of {t.quantity} sold · {STATE[t.salesState]}</div></div>
            <b className="price">{naira(t.priceMinor)}</b>
          </div>
          <form className="pair" onSubmit={(e) => { e.preventDefault(); void patch(t.id, { quantity: Number(new FormData(e.currentTarget).get("quantity")) }); }}>
            <input name="quantity" type="number" min={published ? t.quantity : Math.max(1, t.sold + t.reserved)} defaultValue={t.quantity} aria-label={`${t.name} quantity`} />
            <button className="btn ghost sm-btn">{published ? "Add more tickets" : "Save quantity"}</button>
          </form>
          {published && <p className="muted small">Price and name are locked. Quantity can only go up.</p>}
          {t.salesState !== "CLOSED" && (
            <div className="pair">
              {t.salesState === "OPEN" ? (
                <button className="btn ghost sm-btn" onClick={() => void patch(t.id, { salesState: "PAUSED" })}>Make unavailable</button>
              ) : (
                <button className="btn ghost sm-btn" onClick={() => void patch(t.id, { salesState: "OPEN" })}>Reopen sales</button>
              )}
              <button className="btn ghost sm-btn" onClick={() => { if (confirm(`Close ${t.name} sales for good? This can't be undone. Tickets already issued stay valid.`)) void patch(t.id, { salesState: "CLOSED" }); }}>Close for good</button>
            </div>
          )}
        </div>
      ))}
      {categories.length > 0 && (
        <form className="card sm stack" onSubmit={add}>
          <b>Add a ticket category</b>
          <select name="category" required defaultValue="">
            <option value="" disabled>Pick a ticket type</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
          <input name="price" type="number" min={0} step="0.01" placeholder="Price in naira (0 for free)" required />
          <input name="quantity" type="number" min={1} placeholder="How many" required />
          <button className="btn ghost">Add category</button>
        </form>
      )}
    </div>
  );
}
