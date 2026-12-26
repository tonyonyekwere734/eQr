import OrganizationSwitcher from "@/components/OrganizationSwitcher";
import { getContext, requireAuth } from "@/lib/auth";

export default async function OrganizationsPage() {
  const auth = await requireAuth();
  const ctx = await getContext();
  return (
    <OrganizationSwitcher
      organizations={auth.memberships.map((m) => ({ id: m.organizationId, name: m.organization.name, role: m.role }))}
      activeId={ctx?.organizationId ?? null}
    />
  );
}
