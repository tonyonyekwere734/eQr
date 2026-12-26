"use client";

import { useState } from "react";
import { buildTime, parseTime } from "@/lib/datetime";

const HOURS = Array.from({ length: 12 }, (_, i) => String(i + 1));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

// Any hour, any minute, AM or PM. Nothing here knows what time it is now.
export default function TimeSelect({
  label, value, onChange, optional = false,
}: { label: string; value: string; onChange: (time: string) => void; optional?: boolean }) {
  const start = parseTime(value);
  const [hour, setHour] = useState(start.hour);
  const [minute, setMinute] = useState(start.minute);
  const [period, setPeriod] = useState(start.period);

  function commit(h: string, m: string, p: string) {
    setHour(h); setMinute(m); setPeriod(p);
    onChange(buildTime(h, m, p));
  }

  return (
    <fieldset className="group">
      <legend className="lbl">{label}{optional ? " (optional)" : ""}</legend>
      <div className="timepick">
        <select aria-label={`${label}: hour`} value={hour} onChange={(e) => commit(e.target.value, minute || "00", period || "PM")}>
          <option value="" disabled>Hour</option>
          {HOURS.map((h) => <option key={h} value={h}>{h}</option>)}
        </select>
        <select aria-label={`${label}: minute`} value={minute} onChange={(e) => commit(hour || "7", e.target.value, period || "PM")}>
          <option value="" disabled>Min</option>
          {MINUTES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select aria-label={`${label}: AM or PM`} value={period} onChange={(e) => commit(hour || "7", minute || "00", e.target.value)}>
          <option value="" disabled>AM/PM</option>
          <option value="AM">AM</option>
          <option value="PM">PM</option>
        </select>
      </div>
      {optional && hour && <button type="button" className="link-btn" onClick={() => commit("", "", "")}>Clear</button>}
    </fieldset>
  );
}
