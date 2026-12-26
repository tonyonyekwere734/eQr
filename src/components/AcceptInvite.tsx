"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export default function AcceptInvite({ token }: { token: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function accept() {
    setBusy(true);
    setError("");
    const res = await fetch("/api/invitations/accept", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) });
    if (res.ok) {
      router.push("/dashboard");
      router.refresh();
      return;
    }
    setError((await res.json().catch(() => ({}))).error ?? "Something went wrong. Try again.");
    setBusy(false);
  }

  return (
    <>
      <p className="muted">Accepting adds you to the organization with the role and permissions it was sent with.</p>
      <p className="error" role="alert" aria-live="polite">{error}</p>
      <button className="btn" disabled={busy} onClick={() => void accept()}>{busy ? "One moment…" : "Accept invitation"}</button>
    </>
  );
}
