// People register and sign in with an email address or a phone number. Both are stored in one canonical form.

export function normalizeEmail(raw: string): string | null {
  const s = raw.trim().toLowerCase();
  if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return null;
  return s;
}

// Returns E.164 (+2348031234567). Nigerian numbers may be written 0803..., 234803... or +234803...
// Other countries must be written with their + prefix.
export function normalizePhone(raw: string): string | null {
  let s = raw.trim().replace(/[\s\-().]/g, "");
  if (!/^\+?\d+$/.test(s)) return null;
  if (s.startsWith("00")) s = "+" + s.slice(2);
  if (s.startsWith("+")) {
    const d = s.slice(1);
    if (d.startsWith("234")) return /^234[789]\d{9}$/.test(d) ? "+" + d : null;
    return /^[1-9]\d{7,14}$/.test(d) ? "+" + d : null;
  }
  if (/^0[789]\d{9}$/.test(s)) return "+234" + s.slice(1);
  if (/^234[789]\d{9}$/.test(s)) return "+" + s;
  return null;
}

export type Identifier = { kind: "email" | "phone"; value: string };

export function parseIdentifier(raw: string): Identifier | null {
  const t = raw.trim();
  if (!t) return null;
  if (t.includes("@")) {
    const v = normalizeEmail(t);
    return v ? { kind: "email", value: v } : null;
  }
  const v = normalizePhone(t);
  return v ? { kind: "phone", value: v } : null;
}
