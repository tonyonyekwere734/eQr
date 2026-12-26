import TabBar from "@/components/TabBar";
import { getContext, requireAuth } from "@/lib/auth";

// The layout only needs a logged-in user. Each page asks for an organization with requireContext(),
// which sends users who have not chosen one to /dashboard/organizations.
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  await requireAuth();
  const ctx = await getContext();
  return (
    <>
      <div className="screen">{children}</div>
      <TabBar scanOnly={ctx?.role === "GATE_STAFF"} />
    </>
  );
}
