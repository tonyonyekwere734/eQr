"use client";

import { useEffect } from "react";

// The installed app's start page. With a connection: the dashboard. Without: straight to the scanner.
export default function Open() {
  useEffect(() => {
    location.replace(navigator.onLine ? "/dashboard" : "/scanner");
  }, []);
  return (
    <main className="page">
      <p className="muted">Opening…</p>
    </main>
  );
}
