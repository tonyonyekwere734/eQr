"use client";

import { useRouter } from "next/navigation";
import { ScannerEngine } from "@/lib/scanner/engine";
import { idbKV } from "@/lib/scanner/storage";

export default function LogoutButton() {
  const router = useRouter();
  return (
    <button className="btn ghost" onClick={async () => {
      // Guest lists are personal data: remove them from this phone. Scans not yet synced are kept.
      try { await ScannerEngine.clearAll(idbKV()); } catch {}
      await fetch("/api/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    }}>Log out</button>
  );
}
