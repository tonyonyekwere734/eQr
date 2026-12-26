"use client";

import { useRef, useState } from "react";

// Phone photos are large and mobile data is not free: shrink to 1600px wide before uploading.
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("decode"));
      i.src = url;
    });
    const scale = Math.min(1, 1600 / img.naturalWidth);
    const w = Math.max(1, Math.round(img.naturalWidth * scale));
    const h = Math.max(1, Math.round(img.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const g = canvas.getContext("2d");
    if (!g) throw new Error("decode");
    g.drawImage(img, 0, 0, w, h);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("decode"))), "image/jpeg", 0.82),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function CoverUpload({ value, onChange }: { value: string; onChange: (url: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function pick(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError("");
    try {
      const blob = await shrink(file);
      const form = new FormData();
      form.append("file", blob, "cover.jpg");
      const res = await fetch("/api/uploads/cover", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error ?? "Upload failed. Try again.");
      onChange(data.url);
    } catch (e) {
      setError(e instanceof Error && e.message !== "decode" ? e.message : "That image could not be read. Try a JPEG or PNG.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div className="stack">
      <span className="lbl">Cover photo (optional)</span>
      {value ? (
        <div className="cover-preview">
          <img src={value} alt="Cover preview" />
          <div className="pair">
            <button type="button" className="btn ghost sm-btn" onClick={() => input.current?.click()} disabled={busy}>{busy ? "Uploading…" : "Replace"}</button>
            <button type="button" className="btn ghost sm-btn" onClick={() => onChange("")} disabled={busy}>Remove</button>
          </div>
        </div>
      ) : (
        <button type="button" className="drop" onClick={() => input.current?.click()} disabled={busy}>
          <b>{busy ? "Uploading…" : "Add a cover photo"}</b>
          <span className="muted small">A landscape photo looks best. JPEG, PNG or WebP.</span>
        </button>
      )}
      <input ref={input} type="file" accept="image/*" hidden onChange={(e) => void pick(e.target.files?.[0])} />
      <p className="error" role="alert" aria-live="polite">{error}</p>
    </div>
  );
}
