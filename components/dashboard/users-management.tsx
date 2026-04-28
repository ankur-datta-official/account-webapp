'use client';

import type { FormEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';

import { useAuthContext } from '@/components/dashboard/auth-context';
import {
  adminApi,
  type AdminBranch,
  type AdminRole,
  type AdminUser,
} from '@/utils/api/admin';
import { canAccess, getUserAccess } from '@/utils/rbac/access';

type StatusFilter = 'ALL' | 'ACTIVE' | 'INVITED' | 'SUSPENDED';
type ModalState =
  | { type: 'create' }
  | { type: 'edit'; user: AdminUser }
  | null;

const statusOptions: StatusFilter[] = ['ALL', 'ACTIVE', 'INVITED', 'SUSPENDED'];
const editableStatuses = ['ACTIVE', 'INVITED', 'SUSPENDED'];

const getUserName = (membership: AdminUser) => {
  const name = [membership.user.firstName, membership.user.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();

  return name || 'Invited User';
};

const includesQuery = (value: string | null | undefined, query: string) =>
  value?.toLowerCase().includes(query.toLowerCase()) ?? false;

const getFriendlyError = (fallback: string) => fallback;

export function UsersManagement() {
  const { me } = useAuthContext();
  const userAccess = getUserAccess(me);
  const canCreateUsers = canAccess(userAccess, {
    permissions: ['users:invite'],
  });
  const canUpdateUsers = canAccess(userAccess, {
    permissions: ['users:update'],
  });

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [roles, setRoles] = useState<AdminRole[]>([]);
  const [branches, setBranches] = useState<AdminBranch[]>([]);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [modal, setModal] = useState<ModalState>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filteredUsers = useMemo(
    () =>
      users.filter((membership) => {
        const matchesStatus =
          statusFilter === 'ALL' || membership.status === statusFilter;
        const matchesQuery =
          !query ||
          includesQuery(getUserName(membership), query) ||
          includesQuery(membership.user.email, query) ||
          includesQuery(membership.role.name, query) ||
          includesQuery(membership.branch?.name, query);

        return matchesStatus && matchesQuery;
      }),
    [query, statusFilter, users],
  );

  const loadWorkspaceData = async () => {
    setIsLoading(true);
    setError(null);

    try {
      const [usersResponse, rolesResponse, branchesResponse] = await Promise.all([
        adminApi.listUsers(),
        adminApi.listRoles(),
        adminApi.listBranches(),
      ]);

      setUsers(usersResponse);
      setRoles(rolesResponse);
      setBranches(branchesResponse);
    } catch {
      setError(getFriendlyError('Unable to load users. Please try again.'));
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspaceData();
  }, []);

  const upsertLocalUser = (updatedUser: AdminUser) => {
    setUsers((currentUsers) => {
      const existingIndex = currentUsers.findIndex(
        (user) => user.id === updatedUser.id,
      );

      if (existingIndex === -1) {
        return [updatedUser, ...currentUsers];
      }

      return currentUsers.map((user) =>
        user.id === updatedUser.id ? updatedUser : user,
      );
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!modal) {
      return;
    }

    const form = new FormData(event.currentTarget);
    const roleId = String(form.get('roleId') ?? '');
    const branchId = String(form.get('branchId') ?? '') || null;

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      if (modal.type === 'create') {
        const createdUser = await adminApi.createUser({
          email: String(form.get('email') ?? '').trim(),
          firstName: String(form.get('firstName') ?? '').trim() || undefined,
          lastName: String(form.get('lastName') ?? '').trim() || undefined,
          roleId,
          branchId,
        });

        upsertLocalUser(createdUser);
        setMessage('User invitation prepared.');
      } else {
        const updatedUser = await adminApi.updateUser(modal.user.id, {
          roleId,
          branchId,
          status: String(form.get('status') ?? modal.user.status),
        });

        upsertLocalUser(updatedUser);
        setMessage('User access updated.');
      }

      setModal(null);
    } catch {
      setError(
        getFriendlyError(
          modal.type === 'create'
            ? 'Unable to add user. Please check the form and try again.'
            : 'Unable to update user. Please try again.',
        ),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const suspendUser = async (membership: AdminUser) => {
    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const suspendedUser = await adminApi.deleteUser(membership.id);
      upsertLocalUser(suspendedUser);
      setMessage(`${membership.user.email} has been suspended.`);
    } catch {
      setError('Unable to suspend user. Please try again.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="workspace-stack">
      <section className="page-intro">
        <div>
          <p className="eyebrow">Users</p>
          <h2>User Management</h2>
        </div>
        <p>
          Manage user access, role assignments, branch context, and account status.
        </p>
      </section>

      <section className="workspace-section users-workspace">
        <div className="users-header">
          <div>
            <h3>Organization users</h3>
            <p>Search and maintain users in the current workspace.</p>
          </div>
          <button
            disabled={!canCreateUsers || isLoading}
            onClick={() => setModal({ type: 'create' })}
            type="button"
          >
            Add User
          </button>
        </div>

        <div className="users-toolbar">
          <label>
            <span>Search</span>
            <input
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, email, role, or branch"
              type="search"
              value={query}
            />
          </label>

          <label>
            <span>Status</span>
            <select
              onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
              value={statusFilter}
            >
              {statusOptions.map((status) => (
                <option key={status} value={status}>
                  {status === 'ALL' ? 'All statuses' : status}
                </option>
              ))}
            </select>
          </label>
        </div>

        {message ? <p className="success-message">{message}</p> : null}
        {error ? (
          <div className="inline-alert" role="alert">
            <p>{error}</p>
            <button
              className="secondary-action"
              disabled={isLoading}
              onClick={() => void loadWorkspaceData()}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : null}

        {isLoading ? (
          <div className="state-panel">
            <p className="eyebrow">Loading</p>
            <h3>Loading users...</h3>
          </div>
        ) : filteredUsers.length ? (
          <div className="users-table" role="table" aria-label="Users">
            <div className="users-table-header" role="row">
              <span role="columnheader">Name</span>
              <span role="columnheader">Email</span>
              <span role="columnheader">Role</span>
              <span role="columnheader">Branch</span>
              <span role="columnheader">Status</span>
              <span role="columnheader">Actions</span>
            </div>

            {filteredUsers.map((membership) => (
              <article className="users-table-row" role="row" key={membership.id}>
                <div role="cell" data-label="Name">
                  <strong>{getUserName(membership)}</strong>
                </div>
                <div role="cell" data-label="Email">
                  {membership.user.email}
                </div>
                <div role="cell" data-label="Role">
                  {membership.role.name}
                </div>
                <div role="cell" data-label="Branch">
                  {membership.branch?.name ?? 'Not assigned'}
                </div>
                <div role="cell" data-label="Status">
                  <span className={`status-pill ${membership.status.toLowerCase()}`}>
                    {membership.status}
                  </span>
                </div>
                <div className="user-actions" role="cell" data-label="Actions">
                  <button
                    className="secondary-action"
                    disabled={!canUpdateUsers || isSaving}
                    onClick={() => setModal({ type: 'edit', user: membership })}
                    type="button"
                  >
                    Edit
                  </button>
                  <button
                    className="secondary-action"
                    disabled={
                      !canUpdateUsers ||
                      isSaving ||
                      membership.status === 'SUSPENDED'
                    }
                    onClick={() => void suspendUser(membership)}
                    type="button"
                  >
                    Suspend
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="state-panel">
            <p className="eyebrow">No users</p>
            <h3>No matching users found</h3>
            <p>
              Adjust your search or add a user when you are ready to invite someone.
            </p>
          </div>
        )}
      </section>

      {modal ? (
        <UserModal
          branches={branches}
          canUpdateUsers={canUpdateUsers}
          isSaving={isSaving}
          modal={modal}
          onClose={() => setModal(null)}
          onSubmit={handleSubmit}
          roles={roles}
        />
      ) : null}
    </div>
  );
}

function UserModal({
  branches,
  canUpdateUsers,
  isSaving,
  modal,
  onClose,
  onSubmit,
  roles,
}: {
  branches: AdminBranch[];
  canUpdateUsers: boolean;
  isSaving: boolean;
  modal: Exclude<ModalState, null>;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  roles: AdminRole[];
}) {
  const isEdit = modal.type === 'edit';
  const user = modal.type === 'edit' ? modal.user : undefined;
  const canSubmit = modal.type === 'create' || canUpdateUsers;

  return (
    <div className="modal-backdrop" role="presentation">
      <form className="modal-panel user-modal" onSubmit={onSubmit}>
        <div className="modal-heading">
          <div>
            <p className="eyebrow">{isEdit ? 'Edit user' : 'Add user'}</p>
            <h3>{user ? getUserName(user) : 'Create workspace user'}</h3>
          </div>
          <button className="secondary-action" onClick={onClose} type="button">
            Close
          </button>
        </div>

        {isEdit ? null : (
          <>
            <label>
              Email
              <input
                autoComplete="email"
                name="email"
                placeholder="person@company.com"
                required
                type="email"
              />
            </label>

            <div className="form-grid-two">
              <label>
                First name
                <input name="firstName" placeholder="First name" />
              </label>
              <label>
                Last name
                <input name="lastName" placeholder="Last name" />
              </label>
            </div>
          </>
        )}

        <label>
          Role
          <select defaultValue={user?.role.id ?? ''} name="roleId" required>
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
          <select defaultValue={user?.branch?.id ?? ''} name="branchId">
            <option value="">No branch</option>
            {branches.map((branch) => (
              <option key={branch.id} value={branch.id}>
                {branch.name}
              </option>
            ))}
          </select>
        </label>

        {isEdit ? (
          <label>
            Status
            <select defaultValue={user?.status} name="status" required>
              {editableStatuses.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="modal-actions">
          <button disabled={!canSubmit || isSaving} type="submit">
            {isSaving
              ? 'Saving...'
              : isEdit
                ? 'Save changes'
                : 'Add user'}
          </button>
          <button className="secondary-action" onClick={onClose} type="button">
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
