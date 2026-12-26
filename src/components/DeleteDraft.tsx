"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function DeleteDraft({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  async function remove() {
    if (!confirm("Delete this draft? This can't be undone.")) return;
    const res = await fetch(`/api/events/${eventId}`, { method: "DELETE" });
    if (res.ok) return router.push("/dashboard/events");
    setError((await res.json().catch(() => ({}))).error ?? "Something went wrong.");
  }
  return (
    <>
      <button type="button" className="btn ghost" onClick={() => void remove()}>Delete draft</button>
      <p className="error" role="alert" aria-live="polite">{error}</p>
    </>
  );
}
