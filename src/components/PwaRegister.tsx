"use client";

import { useEffect, useState } from "react";

export default function PwaRegister() {
  const [update, setUpdate] = useState(false);

  useEffect(() => {
    if (
      process.env.NODE_ENV !== "production" ||
      !("serviceWorker" in navigator) ||
      typeof navigator.serviceWorker?.register !== "function"
    ) {
      return;
    }

    navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((reg) => {
        reg.addEventListener("updatefound", () => {
          const incoming = reg.installing;

          incoming?.addEventListener("statechange", () => {
            if (
              incoming.state === "installed" &&
              navigator.serviceWorker.controller
            ) {
              setUpdate(true);
            }
          });
        });
      })
      .catch((error) => {
        console.error("Service worker registration failed:", error);
      });
  }, []);

  if (!update) return null;

  return (
    <div className="update-banner" role="status">
      A new version is ready.
      <button type="button" onClick={() => location.reload()}>
        Reload
      </button>
    </div>
  );
}