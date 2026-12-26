"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

// Publishing is the only status change an organizer can make; a published event cannot be unpublished.
export default function StatusButton({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function publish() {
    setBusy(true);
    setError("");
    const res = await fetch(`/api/events/${eventId}/status`, { method: "PATCH" });
    if (res.ok) {
      router.refresh();
      setBusy(false);
      return;
    }
    setError((await res.json().catch(() => ({}))).error ?? "Something went wrong.");
    setBusy(false);
  }

  return (
    <>
      <button type="button" className="btn" onClick={publish} disabled={busy}>{busy ? "One moment…" : "Publish event"}</button>
      <p className="error" role="alert" aria-live="polite">{error}</p>
    </>
  );
}
