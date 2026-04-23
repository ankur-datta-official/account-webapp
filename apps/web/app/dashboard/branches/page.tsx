import { requireAccess } from '@/utils/rbac/server';

export default async function DashboardBranchesPage() {
  await requireAccess({ permissions: ['branches:read'] });

  return (
    <section className="placeholder-page">
      <p className="eyebrow">Branches</p>
      <h2>Branch management</h2>
      <p>
        This workspace section is ready for the upcoming branch operations flow.
      </p>
    </section>
  );
}
