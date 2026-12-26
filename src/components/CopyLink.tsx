"use client";

import { useState } from "react";

export default function CopyLink({ path, label = "Copy link" }: { path: string; label?: string }) {
  const [done, setDone] = useState(false);
  async function copy() {
    const url = window.location.origin + path;
    try {
      await navigator.clipboard.writeText(url);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    } catch {
      window.prompt("Copy this link", url); // clipboard is blocked on plain http addresses
    }
  }
  return <button type="button" className="btn ghost sm-btn" onClick={copy}>{done ? "Copied" : label}</button>;
}
