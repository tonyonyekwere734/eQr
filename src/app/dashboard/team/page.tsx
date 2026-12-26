import { redirect } from "next/navigation";
import TeamPanel from "@/components/TeamPanel";
import { requireContext } from "@/lib/auth";
import { has } from "@/lib/permissions";

// Functional team management. The final look comes with the organizer screens.
export default async function Team() {
  const ctx = await requireContext();
  const actor = { role: ctx.role, status: "ACTIVE" as const, isPrimary: ctx.isPrimary, grants: ctx.grants };
  if (!has(actor, "team.manage")) redirect("/dashboard/profile");
  return (
    <>
      <h1 className="d">Team</h1>
      <TeamPanel isPrimary={ctx.isPrimary} />
    </>
  );
}
