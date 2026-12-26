import Link from "next/link";
import SecurityPanel from "@/components/SecurityPanel";
import { requireAuth } from "@/lib/auth";
import { PASSWORD_HELP } from "@/lib/password";

// Functional account security. The final look comes with the attendee Profile screen.
export default async function Security() {
  const { user } = await requireAuth();
  return (
    <main className="page">
      <h1 className="d">Account security</h1>
      <SecurityPanel email={user.email} phone={user.phone} passwordHelp={PASSWORD_HELP} />
      <Link href="/dashboard/profile" className="btn ghost">Back</Link>
    </main>
  );
}
