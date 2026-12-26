import type { Mail } from "@/lib/mail";

const when = (d: Date) => d.toUTCString();

export const newDeviceMail = (to: string, name: string, device: string, at: Date): Mail => ({
  to,
  subject: "New sign-in to your account",
  text: `Hi ${name},\n\nYour account was just signed in to from a device we haven't seen before.\n\nDevice: ${device}\nTime: ${when(at)}\n\nIf this was you, no action is needed. If it wasn't, sign in, change your password and sign out of other devices from your account security page.`,
});

export const passwordChangedMail = (to: string, name: string, at: Date): Mail => ({
  to,
  subject: "Your password was changed",
  text: `Hi ${name},\n\nThe password on your account was changed at ${when(at)}.\n\nIf you did this, no action is needed. If you didn't, contact support straight away.`,
});
