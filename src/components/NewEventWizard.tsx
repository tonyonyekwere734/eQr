"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import CoverUpload from "@/components/CoverUpload";
import TicketTypePicker, { type Cat } from "@/components/TicketTypePicker";
import TimeSelect from "@/components/TimeSelect";
import { describeTime, doorsLocal, joinLocal } from "@/lib/datetime";
import { COMMON_TIMEZONES, zonedLocalToUtc } from "@/lib/zone";

type Category = { id: string; name: string };
type SeriesOpt = { id: string; name: string; kind: string };
type Format = "SINGLE" | "TOUR" | "MULTI_DAY" | "RECURRING";
type TicketRow = { categoryId: string; paid: boolean; price: string; quantity: string; description: string };

const FORMATS: { value: Format; title: string; desc: string }[] = [
  { value: "SINGLE", title: "Single event", desc: "One date, one venue" },
  { value: "TOUR", title: "Tour", desc: "Same show in several cities" },
  { value: "MULTI_DAY", title: "Multi-day", desc: "Festival or conference over several days" },
  { value: "RECURRING", title: "Recurring", desc: "Repeating sessions, like weekly services" },
];
const GROUP: Record<Format, string> = { SINGLE: "", TOUR: "tour", MULTI_DAY: "multi-day event", RECURRING: "recurring series" };
const TITLES = ["What are you hosting?", "Where and when?", "Set up tickets", "Review and create"];

export default function NewEventWizard({
  categories, series, ticketTypes,
}: { categories: Category[]; series: SeriesOpt[]; ticketTypes: Cat[] }) {
  const router = useRouter();
  const [step, setStep] = useState(1);
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? "");
  const [format, setFormat] = useState<Format>("SINGLE");
  const [seriesChoice, setSeriesChoice] = useState("new");
  const [seriesName, setSeriesName] = useState("");
  const [cover, setCover] = useState("");
  const [f, setF] = useState({ name: "", city: "", venue: "", startDate: "", startTime: "", doorsTime: "", timezone: "Africa/Lagos", capacity: "", registrationMode: "OPEN" });
  const [cats, setCats] = useState<Cat[]>(ticketTypes);
  const first = cats.find((c) => c.name === "General Admission") ?? cats[0];
  const [tickets, setTickets] = useState<TicketRow[]>([{ categoryId: first?.id ?? "", paid: false, price: "", quantity: "", description: "" }]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const capacity = Number(f.capacity);
  const allocated = tickets.reduce((n, t) => n + (Number(t.quantity) || 0), 0);
  const kindSeries = series.filter((s) => s.kind === format);
  const grouped = format !== "SINGLE";
  const startsAt = joinLocal(f.startDate, f.startTime);
  const doorsAt = doorsLocal(startsAt, f.doorsTime);
  const startUtc = startsAt ? zonedLocalToUtc(startsAt, f.timezone) : null;
  const inPast = !!startUtc && startUtc.getTime() < Date.now();
  const zoneName = COMMON_TIMEZONES.find((z) => z.id === f.timezone)?.label ?? f.timezone;
  const taken = new Set(tickets.map((t) => t.categoryId));
  const anyPaid = tickets.some((t) => t.paid);

  const setField = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const setTicket = (i: number, patch: Partial<TicketRow>) => setTickets(tickets.map((t, j) => (j === i ? { ...t, ...patch } : t)));

  async function suggest(name: string, description: string) {
    const res = await fetch("/api/ticket-categories", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description: description || undefined }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false as const, error: (data.error as string) ?? "Could not add it. Try again." };
    const cat = data.category as Cat;
    setCats((prev) => (prev.some((c) => c.id === cat.id) ? prev : [...prev, cat]));
    return { ok: true as const, cat };
  }

  function addTicket() {
    const next = cats.find((c) => !taken.has(c.id));
    if (next) setTickets([...tickets, { categoryId: next.id, paid: false, price: "", quantity: "", description: "" }]);
  }

  function stepError(): string {
    if (step === 1) return categoryId ? "" : "Pick a type of event.";
    if (step === 2) {
      if (grouped && seriesChoice === "new" && seriesName.trim().length < 2) return `Name your ${GROUP[format]}.`;
      if (f.name.trim().length < 2) return "Give the event a name.";
      if (f.city.trim().length < 2 || f.venue.trim().length < 2) return "Add the city and the venue.";
      if (!f.startDate || !f.startTime) return "Pick the date and the time it starts.";
      if (!Number.isInteger(capacity) || capacity < 1) return "Enter the capacity as a whole number.";
    }
    if (step === 3) {
      for (const t of tickets) {
        if (!t.categoryId) return "Choose a ticket type for every ticket.";
        if (t.paid && !(Number(t.price) > 0)) return "Enter a price for each paid ticket.";
        const q = Number(t.quantity);
        if (!Number.isInteger(q) || q < 1) return "Enter how many tickets each type has.";
      }
      if (allocated > capacity) return `You allocated ${allocated} tickets but capacity is ${capacity}.`;
    }
    return "";
  }

  function next() {
    const e = stepError();
    setError(e);
    if (!e) setStep(step + 1);
  }
  function back() {
    if (step === 1) { router.push("/dashboard"); return; }
    setError("");
    setStep(step - 1);
  }

  async function create() {
    setBusy(true);
    setError("");
    const res = await fetch("/api/events", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        categoryId, format,
        seriesId: grouped && seriesChoice !== "new" ? seriesChoice : undefined,
        seriesName: grouped && seriesChoice === "new" ? seriesName : undefined,
        name: f.name, city: f.city, venue: f.venue,
        startsAt, doorsAt: doorsAt || undefined, timezone: f.timezone,
        coverImageUrl: cover || undefined,
        capacity, registrationMode: f.registrationMode,
        tickets: tickets.map((t) => ({
          categoryId: t.categoryId,
          description: t.description.trim() || undefined,
          priceMinor: t.paid ? Math.round(Number(t.price) * 100) : 0,
          quantity: Number(t.quantity),
        })),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok) {
      router.push(`/dashboard/events/${data.id}`);
      router.refresh();
      return;
    }
    setError(data.error ?? "Could not create the event. Try again.");
    setBusy(false);
  }

  return (
    <div className="wizard">
      <div className="row">
        <button type="button" className="iconbtn" aria-label="Back" onClick={back}>←</button>
        <b className="d">New event</b>
        <span className="muted small step-count">{step} / 4</span>
      </div>
      <div className="bars" aria-hidden="true">{[1, 2, 3, 4].map((n) => <i key={n} className={n <= step ? "on" : ""} />)}</div>
      <h1 className="d">{TITLES[step - 1]}</h1>

      {step === 1 && (
        <>
          <fieldset className="group"><legend className="lbl">Type of event</legend>
            <div className="chips">
              {categories.map((c) => (
                <label key={c.id} className="opt chip-opt">
                  <input type="radio" name="category" checked={categoryId === c.id} onChange={() => setCategoryId(c.id)} />
                  {c.name}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="group"><legend className="lbl">Format</legend>
            <div className="stack">
              {FORMATS.map((o) => (
                <label key={o.value} className="opt">
                  <input type="radio" name="format" checked={format === o.value}
                         onChange={() => { setFormat(o.value); setSeriesChoice("new"); }} />
                  <span className="dot" />
                  <span><b>{o.title}</b><span className="muted small block">{o.desc}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          {grouped && <p className="muted small">You add each part as its own event with its own venue, tickets and guest list.</p>}
        </>
      )}

      {step === 2 && (
        <>
          <CoverUpload value={cover} onChange={setCover} />
          {grouped && (
            <>
              {kindSeries.length > 0 && (
                <label className="field">Part of
                  <select value={seriesChoice} onChange={(e) => setSeriesChoice(e.target.value)}>
                    <option value="new">Create a new {GROUP[format]}</option>
                    {kindSeries.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </label>
              )}
              {seriesChoice === "new" && (
                <label className="field">Name of the {GROUP[format]}
                  <input value={seriesName} onChange={(e) => setSeriesName(e.target.value)} maxLength={80} />
                </label>
              )}
            </>
          )}
          <label className="field">{format === "TOUR" ? "Event name (usually the city)" : "Event name"}
            <input value={f.name} onChange={setField("name")} maxLength={100} />
          </label>
          <label className="field">City<input value={f.city} onChange={setField("city")} maxLength={60} /></label>
          <label className="field">Venue<input value={f.venue} onChange={setField("venue")} maxLength={100} /></label>

          <label className="field">Date
            <input type="date" value={f.startDate} onChange={setField("startDate")} />
          </label>
          <TimeSelect label="Starts at" value={f.startTime} onChange={(t) => setF((p) => ({ ...p, startTime: t }))} />
          <TimeSelect label="Doors open" optional value={f.doorsTime} onChange={(t) => setF((p) => ({ ...p, doorsTime: t }))} />
          {doorsAt && <p className="muted small">Doors open {doorsAt.slice(0, 10) === f.startDate ? "the same day" : "the evening before"}.</p>}
          <label className="field">Time zone
            <select value={f.timezone} onChange={setField("timezone")}>
              {COMMON_TIMEZONES.map((z) => <option key={z.id} value={z.id}>{z.label}</option>)}
            </select>
          </label>
          {inPast && <p className="notice-inline">This time has already passed, so people will not be able to register. You can still create the event.</p>}

          <label className="field">Capacity
            <input type="number" inputMode="numeric" min={1} value={f.capacity} onChange={setField("capacity")} />
          </label>
          <fieldset className="group"><legend className="lbl">Registration</legend>
            <div className="pair">
              {[["OPEN", "Open"], ["APPROVAL", "Needs approval"]].map(([v, l]) => (
                <label key={v} className="opt chip-opt center-opt">
                  <input type="radio" name="mode" checked={f.registrationMode === v} onChange={() => setF({ ...f, registrationMode: v })} />
                  {l}
                </label>
              ))}
            </div>
          </fieldset>
        </>
      )}

      {step === 3 && (
        <>
          <p className="muted small">Choose from the standard list. Allocated {allocated} of {capacity || 0}.</p>
          {tickets.map((t, i) => (
            <div key={i} className="card sm stack">
              <span className="lbl">Ticket type</span>
              <TicketTypePicker categories={cats} value={t.categoryId} taken={taken} onSuggest={suggest}
                                onChange={(id) => setTicket(i, { categoryId: id })} />
              <div className="seg" role="radiogroup" aria-label="Pricing">
                <label><input type="radio" name={`pricing-${i}`} checked={!t.paid} onChange={() => setTicket(i, { paid: false, price: "" })} />Free</label>
                <label><input type="radio" name={`pricing-${i}`} checked={t.paid} onChange={() => setTicket(i, { paid: true })} />Paid</label>
              </div>
              <div className="pair">
                {t.paid && (
                  <label className="field">Price (₦)
                    <input type="number" inputMode="decimal" min={1} value={t.price} onChange={(e) => setTicket(i, { price: e.target.value })} />
                  </label>
                )}
                <label className="field">Quantity
                  <input type="number" inputMode="numeric" min={1} value={t.quantity} onChange={(e) => setTicket(i, { quantity: e.target.value })} />
                </label>
              </div>
              <label className="field">What is included (optional)
                <input value={t.description} maxLength={140} onChange={(e) => setTicket(i, { description: e.target.value })} />
              </label>
              {tickets.length > 1 && <button type="button" className="link-btn" onClick={() => setTickets(tickets.filter((_, j) => j !== i))}>Remove this ticket</button>}
            </div>
          ))}
          {anyPaid && <p className="muted small">Online payment is arriving soon. Paid tickets appear on the event page but cannot be bought until it is switched on.</p>}
          {tickets.length < 10 && cats.some((c) => !taken.has(c.id)) && (
            <button type="button" className="btn ghost" onClick={addTicket}>Add another ticket type</button>
          )}
        </>
      )}

      {step === 4 && (
        <div className="card stack review">
          {cover && <img className="review-cover" src={cover} alt="Cover preview" />}
          <div><span className="muted small">Type</span><b>{categories.find((c) => c.id === categoryId)?.name}</b></div>
          <div><span className="muted small">Format</span><b>{FORMATS.find((o) => o.value === format)?.title}</b></div>
          {grouped && <div><span className="muted small">Part of</span><b>{seriesChoice === "new" ? seriesName : series.find((s) => s.id === seriesChoice)?.name}</b></div>}
          <div><span className="muted small">Event</span><b>{f.name}</b></div>
          <div><span className="muted small">Where</span><b>{f.venue}, {f.city}</b></div>
          <div><span className="muted small">When</span><b>{f.startDate} at {describeTime(f.startTime)} · {zoneName}</b></div>
          {f.doorsTime && <div><span className="muted small">Doors open</span><b>{describeTime(f.doorsTime)}</b></div>}
          <div><span className="muted small">Capacity</span><b>{capacity}</b></div>
          <div><span className="muted small">Registration</span><b>{f.registrationMode === "OPEN" ? "Open" : "Needs approval"}</b></div>
          <div><span className="muted small">Tickets</span>
            <b>{tickets.map((t) => `${cats.find((c) => c.id === t.categoryId)?.name ?? "Ticket"} · ${t.paid ? "₦" + Number(t.price).toLocaleString("en-NG") : "Free"} × ${t.quantity}`).join("\n")}</b>
          </div>
          <p className="muted small">It is saved as a draft. You can change it before publishing.</p>
        </div>
      )}

      <p className="error" role="alert" aria-live="polite">{error}</p>
      <div className="spacer" />
      {step < 4
        ? <button type="button" className="btn" onClick={next}>Continue</button>
        : <button type="button" className="btn" onClick={create} disabled={busy}>{busy ? "Creating…" : "Create event"}</button>}
    </div>
  );
}
