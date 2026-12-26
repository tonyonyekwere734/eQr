"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function DecisionButtons({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function decide(decision: "APPROVE" | "DECLINE") {
    setBusy(true);
    setError("");
    const res = await fetch(`/api/registrations/${id}/decision`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    if (res.ok) {
      router.refresh();
      return;
    }
    const data = await res.json().catch(() => ({}));
    setError(data.error ?? "Something went wrong.");
    setBusy(false);
  }

  return (
    <>
      <div className="pair">
        <button type="button" className="btn ghost sm-btn" disabled={busy} onClick={() => decide("DECLINE")}>Decline</button>
        <button type="button" className="btn sm-btn" disabled={busy} onClick={() => decide("APPROVE")}>Approve</button>
      </div>
      <p className="error" role="alert" aria-live="polite">{error}</p>
    </>
  );
}
