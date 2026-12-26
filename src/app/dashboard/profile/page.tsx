import Link from "next/link";
import InstallPrompt from "@/components/InstallPrompt";
import LogoutButton from "@/components/LogoutButton";
import { requireContext } from "@/lib/auth";
import { has } from "@/lib/permissions";

const ROLES = { OWNER: "Owner", MANAGER: "Manager", GATE_STAFF: "Gate staff" } as const;

export default async function Profile() {
  const ctx = await requireContext();
  return (
    <>
      <h1 className="d">Profile</h1>
      <div className="card stack review">
        <div><span className="muted small">Name</span><b>{ctx.userName}</b></div>
        <div><span className="muted small">Organization</span><b>{ctx.organizationName}</b></div>
        <div><span className="muted small">Role</span><b>{ROLES[ctx.role]}</b></div>
      </div>
      <Link href="/dashboard/organizations" className="btn ghost">
        {ctx.organizations.length > 1 ? "Switch organization" : "Organizations"}
      </Link>
      {has({ role: ctx.role, status: "ACTIVE", isPrimary: ctx.isPrimary, grants: ctx.grants }, "team.manage") && (
        <Link href="/dashboard/team" className="btn ghost">Team</Link>
      )}
      <Link href="/account/security" className="btn ghost">Account security</Link>
      <InstallPrompt />
      <LogoutButton />
    </>
  );
}
