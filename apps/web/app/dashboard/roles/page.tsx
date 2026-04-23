import { requireAccess } from '@/utils/rbac/server';

export default async function DashboardRolesPage() {
  await requireAccess({ permissions: ['roles:read'] });

  return (
    <section className="placeholder-page">
      <p className="eyebrow">Roles</p>
      <h2>Role management</h2>
      <p>
        This workspace section is ready for the upcoming role configuration flow.
      </p>
    </section>
  );
}
