import { BalanceSheetManagement } from '@/components/dashboard/balance-sheet-management';
import { requireAccess } from '@/utils/rbac/server';

export default async function DashboardBalanceSheetPage() {
  await requireAccess({ roles: ['admin', 'owner'] });

  return <BalanceSheetManagement />;
}
