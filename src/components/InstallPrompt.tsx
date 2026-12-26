"use client";

import { useEffect, useState } from "react";

type InstallEvent = Event & { prompt: () => Promise<void> };

// Android and desktop Chrome can install with one tap. iPhone has to use Share > Add to Home Screen.
export default function InstallPrompt() {
  const [evt, setEvt] = useState<InstallEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    setInstalled(standalone);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    const onPrompt = (e: Event) => { e.preventDefault(); setEvt(e as InstallEvent); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (installed) return <p className="muted small">Installed. Open it from your home screen.</p>;
  if (evt) return <button type="button" className="btn" onClick={async () => { await evt.prompt(); setEvt(null); }}>Install app</button>;
  if (ios) {
    return (
      <div className="card sm stack">
        <b>Install on iPhone</b>
        <p className="muted small">Tap the Share button in Safari, then "Add to Home Screen". Open it from the home screen once while online so the scanner is ready for the gate.</p>
      </div>
    );
  }
  return null;
}
