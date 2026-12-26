"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function StatusButton({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function publish() {
    setBusy(true);
    setError("");

    try {
      const res = await fetch(`/api/events/${eventId}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ status: "PUBLISHED" }),
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        setError(data.error ?? "Could not publish event.");
        return;
      }

      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn"
        onClick={publish}
        disabled={busy}
      >
        {busy ? "Publishing..." : "Publish event"}
      </button>

      {error && (
        <p className="error" role="alert" aria-live="polite">
          {error}
        </p>
      )}
    </>
  );
}
