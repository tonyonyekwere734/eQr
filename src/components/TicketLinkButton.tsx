"use client";

import { useState } from "react";

// Makes a fresh ticket link for a guest and copies it, so it can be sent on WhatsApp until email delivery exists.
export default function TicketLinkButton({ registrationId }: { registrationId: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "error">("idle");

  async function go() {
    setState("busy");
    const res = await fetch(`/api/registrations/${registrationId}/ticket-link`, { method: "POST" });
    if (!res.ok) { setState("error"); return; }
    const { path } = (await res.json()) as { path: string };
    const url = window.location.origin + path;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt("Copy this link and send it to the guest", url);
    }
    setState("done");
  }

  return (
    <div className="stack-sm">
      <button type="button" className="btn ghost sm-btn" onClick={go} disabled={state === "busy"}>
        {state === "busy" ? "One moment…" : "Copy ticket link"}
      </button>
      {state === "done" && <p className="muted small">Copied. Any earlier link for this guest no longer works.</p>}
      {state === "error" && <p className="error">Could not make a link. Try again.</p>}
    </div>
  );
}
