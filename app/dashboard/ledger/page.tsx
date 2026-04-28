import { LedgerManagement } from '@/components/dashboard/ledger-management';
import { requireAccess } from '@/utils/rbac/server';

export default async function DashboardLedgerPage() {
  await requireAccess({ roles: ['admin', 'owner'] });

  return <LedgerManagement />;
}
