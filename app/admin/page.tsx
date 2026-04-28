'use client';

import { type FormEvent, useEffect, useMemo, useState } from 'react';

import {
  adminApi,
  type AdminBranch,
  type AdminRole,
  type AdminUser,
} from '@/utils/api/admin';
import { getMe, type MeResponse } from '@/utils/api/me';
import { createClient } from '@/utils/supabase/client';

type View = 'dashboard' | 'users' | 'roles' | 'branches';
type ModalMode =
  | { type: 'user'; item?: AdminUser }
  | { type: 'role'; item?: AdminRole }
  | { type: 'branch'; item?: AdminBranch }
  | null;

const navItems: Array<{ id: View; label: string }> = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'users', label: 'User Management' },
  { id: 'roles', label: 'Role Management' },
  { id: 'branches', label: 'Branch Management' },
];

const permissionKeys = [
  'organizations:read',
  'organizations:update',
  'roles:read',
  'roles:create',
  'roles:update',
  'roles:permissions:update',
  'branches:read',
  'branches:create',
  'branches:update',
  'branches:delete',
  'users:read',
  'users:invite',
  'users:update',
];

const includesQuery = (value: string | null | undefined, query: string) =>
  value?.toLowerCase().includes(query.toLowerCase()) ?? false;

export default function AdminPage() {
  const [view, setView] = useState<View>('dashboard');
  const [me, setMe] = useState<MeResponse | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [branches, setBranches] = useState<AdminBranch[]>([]);
  const [status, setStatus] = useState('Loading admin workspace...');
  const [isLoading, setIsLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [modal, setModal] = useState<ModalMode>(null);
  const [isSaving, setIsSaving] = useState(false);

  const activeMembership = me?.memberships[0];
  const canManage = me?.roles.includes('admin') || me?.roles.includes('owner');

  const filteredUsers = useMemo(
    () =>
      users.filter(
        (membership) =>
          includesQuery(membership.user.email, query) ||
          includesQuery(membership.user.firstName, query) ||
          includesQuery(membership.user.lastName, query) ||
          includesQuery(membership.role.name, query) ||
          includesQuery(membership.branch?.name, query),
      ),
    [query, users],
  );

  const filteredRoles = useMemo(
    () =>
      roles.filter(
        (role) =>
          includesQuery(role.name, query) ||
          includesQuery(role.key, query) ||
          role.rolePermissions.some((item) =>
            includesQuery(item.permission.key, query),
          ),
      ),
    [query, roles],
  );

  const filteredBranches = useMemo(
    () =>
      branches.filter(
        (branch) =>
          includesQuery(branch.name, query) ||
          includesQuery(branch.code, query) ||
          includesQuery(branch.status, query),
      ),
    [branches, query],
  );

  const loadDashboard = async () => {
    setIsLoading(true);

    try {
      const supabase = createClient();
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        setStatus('No active session. Sign in before opening admin.');
        return;
      }

      const [meResponse, usersResponse, rolesResponse, branchesResponse] =
        await Promise.all([
          getMe(session.access_token),
          adminApi.listUsers(),
          adminApi.listRoles(),
          adminApi.listBranches(),
        ]);

      setMe(meResponse);
      setUsers(usersResponse);
      setRoles(rolesResponse);
      setBranches(branchesResponse);
      setStatus('Admin workspace loaded.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to load admin.');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadDashboard();
  }, []);

  const handleModalSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!modal) {
      return;
    }

    const form = new FormData(event.currentTarget);
    setIsSaving(true);

    try {
      if (modal.type === 'user') {
        const body = {
          email: String(form.get('email') ?? ''),
          firstName: String(form.get('firstName') ?? ''),
          lastName: String(form.get('lastName') ?? ''),
          roleId: String(form.get('roleId') ?? ''),
          branchId: String(form.get('branchId') ?? '') || null,
          status: String(form.get('status') ?? 'INVITED'),
        };

        if (modal.item) {
          await adminApi.updateUser(modal.item.id, {
            roleId: body.roleId,
            branchId: body.branchId,
            status: body.status,
          });
        } else {
          await adminApi.createUser(body);
        }
      }

      if (modal.type === 'role') {
        const permissions = form
          .getAll('permissions')
          .map((permission) => String(permission));
        const body = {
          name: String(form.get('name') ?? ''),
          key: String(form.get('key') ?? ''),
          description: String(form.get('description') ?? ''),
          permissions,
        };

        if (modal.item) {
          await adminApi.updateRole(modal.item.id, body);
        } else {
          await adminApi.createRole(body);
        }
      }

      if (modal.type === 'branch') {
        const body = {
          name: String(form.get('name') ?? ''),
          code: String(form.get('code') ?? ''),
          status: String(form.get('status') ?? 'ACTIVE'),
        };

        if (modal.item) {
          await adminApi.updateBranch(modal.item.id, body);
        } else {
          await adminApi.createBranch(body);
        }
      }

      setModal(null);
      setStatus('Changes saved.');
      await loadDashboard();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to save.');
    } finally {
      setIsSaving(false);
    }
  };

  const deleteUser = async (membership: AdminUser) => {
    if (!window.confirm(`Suspend ${membership.user.email}?`)) {
      return;
    }

    await adminApi.deleteUser(membership.id);
    await loadDashboard();
  };

  const deleteRole = async (role: AdminRole) => {
    if (!window.confirm(`Delete role ${role.name}?`)) {
      return;
    }

    await adminApi.deleteRole(role.id);
    await loadDashboard();
  };

  const deleteBranch = async (branch: AdminBranch) => {
    if (!window.confirm(`Deactivate branch ${branch.name}?`)) {
      return;
    }

    await adminApi.deleteBranch(branch.id);
    await loadDashboard();
  };

  return (
    <main className="admin-shell">
      <aside className="admin-sidebar">
        <div>
          <p className="eyebrow">Enterprise Accounting</p>
          <h1>Admin</h1>
        </div>
        <select
          aria-label="Admin section"
          className="mobile-nav"
          onChange={(event) => setView(event.target.value as View)}
          value={view}
        >
          {navItems.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <nav>
          {navItems.map((item) => (
            <button
              className={view === item.id ? 'nav-button active' : 'nav-button'}
              key={item.id}
              onClick={() => {
                setView(item.id);
                setQuery('');
              }}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </nav>
      </aside>

      <section className="admin-content">
        <header className="admin-header">
          <div>
            <p className="eyebrow">Workspace</p>
            <h2>{navItems.find((item) => item.id === view)?.label}</h2>
          </div>
          <button onClick={() => void loadDashboard()} type="button">
            {isLoading ? 'Refreshing...' : 'Refresh'}
          </button>
        </header>

        {view === 'dashboard' ? (
          <section className="admin-grid">
            <article className="metric-card">
              <p className="eyebrow">Signed in</p>
              <h3>{me?.user.email ?? 'No session'}</h3>
            </article>
            <button
              className="metric-card clickable-card"
              onClick={() => setView('users')}
              type="button"
            >
              <p className="eyebrow">Users</p>
              <h3>{users.length}</h3>
            </button>
            <button
              className="metric-card clickable-card"
              onClick={() => setView('roles')}
              type="button"
            >
              <p className="eyebrow">Roles</p>
              <h3>{roles.length}</h3>
            </button>
            <button
              className="metric-card clickable-card"
              onClick={() => setView('branches')}
              type="button"
            >
              <p className="eyebrow">Branches</p>
              <h3>{branches.length}</h3>
            </button>
            <article className="metric-card">
              <p className="eyebrow">Organization</p>
              <h3>{activeMembership?.organization.name ?? 'Not assigned'}</h3>
            </article>
            <article className="metric-card">
              <p className="eyebrow">Branch</p>
              <h3>{activeMembership?.branch?.name ?? 'Not assigned'}</h3>
            </article>
            <article className="wide-card">
              <p className="eyebrow">Roles</p>
              <div className="chip-list">
                {me?.roles.map((role) => (
                  <span className="chip" key={role}>
                    {role}
                  </span>
                ))}
              </div>
            </article>
            <article className="wide-card">
              <p className="eyebrow">Permissions</p>
              <div className="chip-list">
                {me?.permissions.map((permission) => (
                  <span className="chip" key={permission}>
                    {permission}
                  </span>
                ))}
              </div>
            </article>
          </section>
        ) : null}

        {view !== 'dashboard' ? (
          <section className="management-card">
            <div className="section-toolbar">
              <div>
                <h3>{navItems.find((item) => item.id === view)?.label}</h3>
                <p className="section-copy">
                  Manage organization-scoped {view}.
                </p>
              </div>
              <button
                disabled={!canManage}
                onClick={() =>
                  setModal(
                    view === 'users'
                      ? { type: 'user' }
                      : view === 'roles'
                        ? { type: 'role' }
                        : { type: 'branch' },
                  )
                }
                type="button"
              >
                Add {view === 'users' ? 'User' : view === 'roles' ? 'Role' : 'Branch'}
              </button>
            </div>

            <input
              aria-label="Search"
              className="search-input"
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${view}`}
              type="search"
              value={query}
            />

            {view === 'users' ? (
              <div className="table-list">
                {filteredUsers.map((membership) => (
                  <article className="row-card" key={membership.id}>
                    <div>
                      <strong>{membership.user.email}</strong>
                      <p>
                        {membership.user.firstName} {membership.user.lastName} -{' '}
                        {membership.status}
                      </p>
                      <p>
                        Role: {membership.role.name} - Branch:{' '}
                        {membership.branch?.name ?? 'None'}
                      </p>
                    </div>
                    <div className="row-actions">
                      <button
                        onClick={() => setModal({ type: 'user', item: membership })}
                        type="button"
                      >
                        Edit
                      </button>
                      <button
                        className="secondary-action"
                        onClick={() => deleteUser(membership)}
                        type="button"
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}

            {view === 'roles' ? (
              <div className="table-list">
                {filteredRoles.map((role) => (
                  <article className="row-card" key={role.id}>
                    <div>
                      <strong>{role.name}</strong>
                      <p>
                        {role.key} {role.isSystem ? '- system role' : ''}
                      </p>
                      <p>
                        Permissions:{' '}
                        {role.rolePermissions
                          .map((item) => item.permission.key)
                          .join(', ') || 'None'}
                      </p>
                    </div>
                    <div className="row-actions">
                      <button
                        onClick={() => setModal({ type: 'role', item: role })}
                        type="button"
                      >
                        Edit
                      </button>
                      <button
                        className="secondary-action"
                        disabled={role.isSystem}
                        onClick={() => deleteRole(role)}
                        type="button"
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}

            {view === 'branches' ? (
              <div className="table-list">
                {filteredBranches.map((branch) => (
                  <article className="row-card" key={branch.id}>
                    <div>
                      <strong>{branch.name}</strong>
                      <p>
                        {branch.code} - {branch.status}
                      </p>
                    </div>
                    <div className="row-actions">
                      <button
                        onClick={() => setModal({ type: 'branch', item: branch })}
                        type="button"
                      >
                        Edit
                      </button>
                      <button
                        className="secondary-action"
                        onClick={() => deleteBranch(branch)}
                        type="button"
                      >
                        Delete
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}
          </section>
        ) : null}

        <p className="status">{status}</p>
      </section>

      {modal ? (
        <div className="modal-backdrop" role="presentation">
          <form className="modal-panel" onSubmit={handleModalSubmit}>
            <div className="section-toolbar">
              <h3>
                {modal.item ? 'Edit' : 'Create'}{' '}
                {modal.type === 'user'
                  ? 'User'
                  : modal.type === 'role'
                    ? 'Role'
                    : 'Branch'}
              </h3>
              <button
                className="secondary-action"
                onClick={() => setModal(null)}
                type="button"
              >
                Close
              </button>
            </div>

            {modal.type === 'user' ? (
              <>
                <label>
                  Email
                  <input
                    defaultValue={modal.item?.user.email}
                    disabled={Boolean(modal.item)}
                    name="email"
                    required
                    type="email"
                  />
                </label>
                <label>
                  First name
                  <input defaultValue={modal.item?.user.firstName} name="firstName" />
                </label>
                <label>
                  Last name
                  <input defaultValue={modal.item?.user.lastName} name="lastName" />
                </label>
                <label>
                  Role
                  <select defaultValue={modal.item?.role.id ?? ''} name="roleId" required>
                    <option value="">Select role</option>
                    {roles.map((role) => (
                      <option key={role.id} value={role.id}>
                        {role.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Branch
                  <select defaultValue={modal.item?.branch?.id ?? ''} name="branchId">
                    <option value="">No branch</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Status
                  <select defaultValue={modal.item?.status ?? 'INVITED'} name="status">
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INVITED">INVITED</option>
                    <option value="SUSPENDED">SUSPENDED</option>
                  </select>
                </label>
              </>
            ) : null}

            {modal.type === 'role' ? (
              <>
                <label>
                  Name
                  <input defaultValue={modal.item?.name} name="name" required />
                </label>
                <label>
                  Key
                  <input defaultValue={modal.item?.key} name="key" required />
                </label>
                <label>
                  Description
                  <input
                    defaultValue={modal.item?.description ?? ''}
                    name="description"
                  />
                </label>
                <div>
                  <p className="eyebrow">Permissions</p>
                  <div className="permission-picker">
                    {permissionKeys.map((permission) => (
                      <label className="check-row" key={permission}>
                        <input
                          defaultChecked={modal.item?.rolePermissions.some(
                            (item) => item.permission.key === permission,
                          )}
                          name="permissions"
                          type="checkbox"
                          value={permission}
                        />
                        {permission}
                      </label>
                    ))}
                  </div>
                </div>
              </>
            ) : null}

            {modal.type === 'branch' ? (
              <>
                <label>
                  Name
                  <input defaultValue={modal.item?.name} name="name" required />
                </label>
                <label>
                  Code
                  <input defaultValue={modal.item?.code} name="code" required />
                </label>
                <label>
                  Status
                  <select defaultValue={modal.item?.status ?? 'ACTIVE'} name="status">
                    <option value="ACTIVE">ACTIVE</option>
                    <option value="INACTIVE">INACTIVE</option>
                  </select>
                </label>
              </>
            ) : null}

            <button disabled={isSaving} type="submit">
              {isSaving ? 'Saving...' : 'Save changes'}
            </button>
          </form>
        </div>
      ) : null}
    </main>
  );
}
