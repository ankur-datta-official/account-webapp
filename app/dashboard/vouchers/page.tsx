import { VouchersManagement } from '@/components/dashboard/vouchers-management';
import { requireAccess } from '@/utils/rbac/server';

export default async function DashboardVouchersPage() {
  await requireAccess({ roles: ['admin', 'owner'] });

  return <VouchersManagement />;
}
