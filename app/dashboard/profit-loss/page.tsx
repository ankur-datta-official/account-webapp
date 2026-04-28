import { ProfitLossManagement } from '@/components/dashboard/profit-loss-management';
import { requireAccess } from '@/utils/rbac/server';

export default async function DashboardProfitLossPage() {
  await requireAccess({ roles: ['admin', 'owner'] });

  return <ProfitLossManagement />;
}
