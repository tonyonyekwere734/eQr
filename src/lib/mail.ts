// Transactional email. Resend is the approved provider. Without RESEND_API_KEY and MAIL_FROM nothing is sent:
// in development the message is printed to the terminal, so local work costs nothing.
export type Mail = { to: string; subject: string; text: string };

// Tests read what would have been sent from here
export const outbox: Mail[] = [];

export async function sendMail(m: Mail): Promise<void> {
  if (process.env.NODE_ENV === "test") {
    outbox.push(m);
    return;
  }
  const key = process.env.RESEND_API_KEY;
  const from = process.env.MAIL_FROM;
  if (!key || !from) {
    if (process.env.NODE_ENV === "production") console.warn("Email not sent: RESEND_API_KEY and MAIL_FROM are not set.");
    else console.log(`\n[email, development only] to: ${m.to}\nsubject: ${m.subject}\n${m.text}\n`);
    return;
  }
  // A failed email must never break the action that triggered it, and the log must not carry personal data
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [m.to], subject: m.subject, text: m.text }),
    });
    if (!res.ok) console.error("Email provider rejected a message, status", res.status);
  } catch {
    console.error("Email provider could not be reached");
  }
}
