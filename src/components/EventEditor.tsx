"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import TimeSelect from "@/components/TimeSelect";
import { doorsLocal, joinLocal } from "@/lib/datetime";
import { COMMON_TIMEZONES, zonedLocalToUtc } from "@/lib/zone";

type Initial = { name: string; description: string; city: string; venue: string; date: string; time: string; doorsTime: string; timezone: string; capacity: number };

export default function EventEditor({ eventId, initial, published }: { eventId: string; initial: Initial; published: boolean }) {
  const router = useRouter();
  const [f, setF] = useState(initial);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof Initial) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF((p) => ({ ...p, [k]: e.target.value }));

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setMsg("");
    const startLocal = joinLocal(f.date, f.time);
    const start = startLocal ? zonedLocalToUtc(startLocal, f.timezone) : null;
    if (!start) return setMsg("Pick the date and the time it starts.");
    const doorsStr = f.doorsTime ? doorsLocal(startLocal, f.doorsTime) : "";
    const doors = doorsStr ? zonedLocalToUtc(doorsStr, f.timezone) : null;
    setBusy(true);
    const res = await fetch(`/api/events/${eventId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: f.name, description: f.description || null, city: f.city, venue: f.venue, timezone: f.timezone,
        startsAt: start.toISOString(), doorsAt: doors ? doors.toISOString() : null, capacity: Number(f.capacity),
      }),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) return setMsg(data.error ?? "Something went wrong.");
    setMsg(data.changed ? "Saved." : "Nothing changed.");
    router.refresh();
  }

  return (
    <form className="card stack" onSubmit={save}>
      {published && <p className="muted small">This event is published. Every change you save is recorded and emailed to the people who registered.</p>}
      <label className="field">Name<input value={f.name} onChange={set("name")} required /></label>
      <label className="field">Description<textarea value={f.description} onChange={set("description")} rows={4} /></label>
      <label className="field">City<input value={f.city} onChange={set("city")} required /></label>
      <label className="field">Venue<input value={f.venue} onChange={set("venue")} required /></label>
      <label className="field">Date<input type="date" value={f.date} onChange={set("date")} required /></label>
      <TimeSelect label="Starts at" value={f.time} onChange={(t) => setF((p) => ({ ...p, time: t }))} />
      <TimeSelect label="Doors open" optional value={f.doorsTime} onChange={(t) => setF((p) => ({ ...p, doorsTime: t }))} />
      <label className="field">Time zone
        <select value={f.timezone} onChange={set("timezone")}>
          {COMMON_TIMEZONES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
        </select>
      </label>
      <label className="field">Capacity<input type="number" min={1} value={f.capacity} onChange={set("capacity")} required /></label>
      <p className="error" role="alert" aria-live="polite">{msg}</p>
      <button className="btn" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
    </form>
  );
}
