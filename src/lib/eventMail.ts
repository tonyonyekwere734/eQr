import type { Mail } from "@/lib/mail";

export const eventChangedMail = (to: string, eventName: string, lines: string[], url: string): Mail => ({
  to,
  subject: `Update to ${eventName}`,
  text: `Something changed for ${eventName}:\n\n${lines.map((l) => `• ${l}`).join("\n")}\n\nSee the event page: ${url}`,
});

export const ticketIssuedMail = (to: string, name: string, eventName: string, whenText: string, venue: string, link: string): Mail => ({
  to,
  subject: `Your ticket for ${eventName}`,
  text: `Hi ${name},\n\nYour ticket for ${eventName} is ready.\n\nWhen: ${whenText}\nWhere: ${venue}\n\nOpen your ticket here (keep this link private, it shows your QR code):\n${link}\n\nShow the QR code at the entrance.`,
});
