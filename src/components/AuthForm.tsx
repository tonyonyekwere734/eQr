"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { PASSWORD_HELP } from "@/lib/password";

export default function AuthForm({ mode }: { mode: "login" | "signup" }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isSignup = mode === "signup";

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const body = Object.fromEntries(new FormData(e.currentTarget));
    const res = await fetch(`/api/auth/${mode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      router.push("/dashboard");
      router.refresh();
      return;
    }
    const data = await res.json().catch(() => ({}));
    setError(data.error ?? "Something went wrong. Try again.");
    setBusy(false);
  }

  return (
    <main className="page">
      <form className="panel" onSubmit={onSubmit}>
        <h1>{isSignup ? "Create your account" : "Welcome back"}</h1>
        <p className="muted">
          {isSignup ? "Create your account. Add an organization name if you will host events." : "Log in with your email or phone number."}
        </p>

        {isSignup && (
          <label className="field">Your name
            <input name="name" autoComplete="name" required minLength={2} />
          </label>
        )}
        {isSignup ? (
          <>
            <label className="field">Email
              <input name="email" type="email" autoComplete="email" />
            </label>
            <label className="field">Phone
              <input name="phone" type="tel" autoComplete="tel" placeholder="0803 123 4567" />
            </label>
            <p className="muted small">Add an email address, a phone number, or both.</p>
          </>
        ) : (
          <label className="field">Email or phone
            <input name="identifier" autoComplete="username" required />
          </label>
        )}
        <label className="field">Password
          <input name="password" type="password" required minLength={isSignup ? 8 : 1}
                 autoComplete={isSignup ? "new-password" : "current-password"} />
        </label>
        {isSignup && (
          <>
            <p className="muted small">{PASSWORD_HELP}</p>
            <label className="field">Organization or artist name (only if you will host events)
              <input name="organizationName" />
            </label>
          </>
        )}

        <p className="error" role="alert" aria-live="polite">{error}</p>
        <button className="btn" disabled={busy}>{busy ? "One moment…" : isSignup ? "Create account" : "Log in"}</button>

        <p className="muted center">
          {isSignup ? <>Already have an account? <Link href="/login">Log in</Link></>
                    : <>New here? <Link href="/signup">Create an account</Link></>}
        </p>
      </form>
    </main>
  );
}
