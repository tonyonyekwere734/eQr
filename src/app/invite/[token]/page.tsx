import Link from "next/link";
import AcceptInvite from "@/components/AcceptInvite";
import { getAuth } from "@/lib/auth";

// Nothing about the organization is shown until the person is signed in and accepts.
export default async function Invite({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const auth = await getAuth();
  return (
    <main className="page">
      <div className="panel stack">
        <h1>You've been invited to join a team</h1>
        {auth ? (
          <AcceptInvite token={token} />
        ) : (
          <>
            <p className="muted">Log in, or create an account with the email address this invitation was sent to, then open this link again.</p>
            <Link href="/login" className="btn">Log in</Link>
            <Link href="/signup" className="btn ghost">Create an account</Link>
          </>
        )}
      </div>
    </main>
  );
}
