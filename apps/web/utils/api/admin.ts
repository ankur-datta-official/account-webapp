import { apiRequest } from '@/utils/api/client';

export type AdminUser = {
  id: string;
  status: string;
  user: {
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    status: string;
  };
  branch: {
    id: string;
    name: string;
    code: string;
    status: string;
  } | null;
  role: {
    id: string;
    key: string;
    name: string;
    rolePermissions: Array<{
      permission: {
        key: string;
        name: string;
      };
    }>;
  };
};

export type AdminRole = {
  id: string;
  name: string;
  key: string;
  description: string | null;
  isSystem: boolean;
  rolePermissions: Array<{
    permission: {
      id: string;
      key: string;
      name: string;
    };
  }>;
};

export type AdminBranch = {
  id: string;
  name: string;
  code: string;
  status: string;
};

export const adminApi = {
  listUsers: () => apiRequest<AdminUser[]>('/admin/users'),
  createUser: (body: {
    email: string;
    firstName?: string;
    lastName?: string;
    roleId: string;
    branchId?: string | null;
  }) =>
    apiRequest<AdminUser>('/admin/users', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateUser: (
    membershipId: string,
    body: { roleId?: string; branchId?: string | null; status?: string },
  ) =>
    apiRequest<AdminUser>(`/admin/users/${membershipId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteUser: (membershipId: string) =>
    apiRequest<AdminUser>(`/admin/users/${membershipId}`, {
      method: 'DELETE',
    }),

  listRoles: () => apiRequest<AdminRole[]>('/admin/roles'),
  createRole: (body: {
    name: string;
    key: string;
    description?: string;
    permissions?: string[];
  }) =>
    apiRequest<AdminRole>('/admin/roles', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateRole: (
    roleId: string,
    body: {
      name?: string;
      key?: string;
      description?: string;
      permissions?: string[];
    },
  ) =>
    apiRequest<AdminRole>(`/admin/roles/${roleId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteRole: (roleId: string) =>
    apiRequest<{ success: boolean }>(`/admin/roles/${roleId}`, {
      method: 'DELETE',
    }),

  listBranches: () => apiRequest<AdminBranch[]>('/admin/branches'),
  createBranch: (body: { name: string; code: string }) =>
    apiRequest<AdminBranch>('/admin/branches', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateBranch: (
    branchId: string,
    body: { name?: string; code?: string; status?: string },
  ) =>
    apiRequest<AdminBranch>(`/admin/branches/${branchId}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteBranch: (branchId: string) =>
    apiRequest<AdminBranch>(`/admin/branches/${branchId}`, {
      method: 'DELETE',
    }),
};
