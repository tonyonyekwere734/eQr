"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { GROUP_ORDER } from "@/lib/ticketCatalogue";

export type Cat = { id: string; name: string; group: string; description: string | null; mine: boolean };
type SuggestFn = (name: string, description: string) => Promise<{ ok: true; cat: Cat } | { ok: false; error: string }>;

// A searchable, scrollable list of the platform's standard ticket types, opened from a button.
// Organizers pick from it; a type that is missing can be suggested from inside the same sheet.
export default function TicketTypePicker({
  categories, value, taken, onChange, onSuggest,
}: { categories: Cat[]; value: string; taken: Set<string>; onChange: (id: string) => void; onSuggest: SuggestFn }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"list" | "new">("list");
  const [q, setQ] = useState("");
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const selected = categories.find((c) => c.id === value);

  function close() { setOpen(false); setMode("list"); setQ(""); setError(""); }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  useEffect(() => { if (open && mode === "list") search.current?.focus(); }, [open, mode]);

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const match = (c: Cat) => !needle || c.name.toLowerCase().includes(needle) || (c.description ?? "").toLowerCase().includes(needle);
    const known = new Set<string>(GROUP_ORDER);
    const extra = [...new Set(categories.map((c) => c.group))].filter((g) => !known.has(g));
    return [...GROUP_ORDER, ...extra]
      .map((g) => ({ g, items: categories.filter((c) => c.group === g && match(c)) }))
      .filter((x) => x.items.length > 0);
  }, [categories, q]);

  async function submitNew(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const r = await onSuggest(name, desc);
    setBusy(false);
    if (!r.ok) { setError(r.error); return; }
    onChange(r.cat.id);
    setName(""); setDesc("");
    close();
  }

  return (
    <>
      <button type="button" className="picker-btn" onClick={() => setOpen(true)} aria-haspopup="dialog">
        <span className="picker-text">
          <b>{selected?.name ?? "Choose a ticket type"}</b>
          {selected?.description && <small>{selected.description}</small>}
        </span>
        <span aria-hidden="true">▾</span>
      </button>

      {open && (
        <div className="sheet-backdrop" onClick={close}>
          <div className="sheet" role="dialog" aria-modal="true" aria-label="Choose a ticket type" onClick={(e) => e.stopPropagation()}>
            <div className="row">
              <b className="d sheet-title">{mode === "list" ? "Ticket type" : "Suggest a ticket type"}</b>
              <button type="button" className="iconbtn" aria-label="Close" onClick={close}>×</button>
            </div>

            {mode === "list" ? (
              <>
                <input ref={search} className="sheet-search" type="search" placeholder="Search ticket types" value={q} onChange={(e) => setQ(e.target.value)} />
                <div className="sheet-list">
                  {groups.length === 0 && <p className="muted small">No match. You can suggest it below.</p>}
                  {groups.map(({ g, items }) => (
                    <div key={g} className="stack-sm">
                      <span className="lbl">{g}</span>
                      {items.map((c) => {
                        const used = taken.has(c.id) && c.id !== value;
                        return (
                          <button key={c.id} type="button" disabled={used} className={c.id === value ? "sheet-item on" : "sheet-item"}
                                  onClick={() => { onChange(c.id); close(); }}>
                            <b>{c.name}{c.mine ? <em className="pending"> · yours, awaiting review</em> : null}</b>
                            {c.description && <small>{c.description}</small>}
                            {used && <small>Already added to this event</small>}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
                <button type="button" className="btn ghost" onClick={() => { setMode("new"); setName(q.trim()); }}>＋ Suggest a new ticket type</button>
              </>
            ) : (
              <form className="stack" onSubmit={submitNew}>
                <p className="muted small">Not on the list? Add it. You can use it straight away, and it joins the shared list after a quick review.</p>
                <label className="field">Name
                  <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required minLength={2} />
                </label>
                <label className="field">What it means (optional)
                  <input value={desc} onChange={(e) => setDesc(e.target.value)} maxLength={120} />
                </label>
                <p className="error" role="alert" aria-live="polite">{error}</p>
                <div className="pair">
                  <button type="button" className="btn ghost" onClick={() => { setMode("list"); setError(""); }}>Back</button>
                  <button className="btn" disabled={busy || name.trim().length < 2}>{busy ? "Adding…" : "Add and use"}</button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
