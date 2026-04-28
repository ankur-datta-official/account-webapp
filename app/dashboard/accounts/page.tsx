import { AccountsManagement } from '@/components/dashboard/accounts-management';
import { requireAccess } from '@/utils/rbac/server';

export default async function DashboardAccountsPage() {
  await requireAccess({});

  return <AccountsManagement />;
}
