"use client";

import { useEffect, useState } from "react";

export default function Countdown({ to }: { to: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);
  if (now === null) return <div className="count-tiles" aria-hidden="true" />;
  const ms = Math.max(0, new Date(to).getTime() - now);
  const d = Math.floor(ms / 86_400_000), h = Math.floor((ms % 86_400_000) / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000);
  return (
    <div className="count-tiles" role="timer" aria-label={`${d} days, ${h} hours, ${m} minutes to go`}>
      <div><b>{d}</b><span>days</span></div>
      <div><b>{h}</b><span>hrs</span></div>
      <div><b>{m}</b><span>min</span></div>
    </div>
  );
}
