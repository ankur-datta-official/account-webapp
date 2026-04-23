import { requireAccess } from '@/utils/rbac/server';
import { UsersManagement } from '@/components/dashboard/users-management';

export default async function DashboardUsersPage() {
  await requireAccess({ permissions: ['users:read'] });

  return <UsersManagement />;
}
