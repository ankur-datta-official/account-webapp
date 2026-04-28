import { RequirePermissions, withAccess } from '@/utils/rbac/server';

function BranchManagementPage() {
  return (
    <main className="home">
      <section className="panel">
        <p className="eyebrow">Branches</p>
        <h1>Branch management</h1>
      </section>
    </main>
  );
}

export default withAccess(
  RequirePermissions('branch:write')(BranchManagementPage),
);
