import { TrialBalanceManagement } from '@/components/dashboard/trial-balance-management';
import { requireAccess } from '@/utils/rbac/server';

export default async function DashboardTrialBalancePage() {
  await requireAccess({ roles: ['admin', 'owner'] });

  return <TrialBalanceManagement />;
}
