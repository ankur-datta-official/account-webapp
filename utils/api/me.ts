import { apiRequest } from './client';

export type BackendMembership = {
  id: string;
  organizationId: string;
  branchId: string | null;
  status: string;
  organization: {
    id: string;
    name: string;
    slug: string;
  };
  branch: {
    id: string;
    name: string;
    code: string;
  } | null;
  role: {
    id: string;
    key: string;
    name: string;
  };
  permissions: string[];
};

export type MeResponse = {
  user: {
    id: string | null;
    supabaseUserId: string;
    email: string | null;
    firstName: string | null;
    lastName: string | null;
    status: string | null;
  };
  roles: string[];
  permissions: string[];
  memberships: BackendMembership[];
};

export const getMe = async (accessToken: string): Promise<MeResponse> => {
  // Use the local Next.js API instead of external backend
  return apiRequest<MeResponse>('/me', { accessToken });
};

export const getMeFromWorkspaceSession = async (
  accessToken?: string,
): Promise<MeResponse> =>
  apiRequest<MeResponse>('/me', accessToken ? { accessToken } : {});
