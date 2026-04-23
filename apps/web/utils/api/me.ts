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

const apiBaseUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://127.0.0.1:4000';

export const getMe = async (accessToken: string): Promise<MeResponse> => {
  let response: Response;

  try {
    response = await fetch(`${apiBaseUrl}/me`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });
  } catch {
    throw new Error(
      `Unable to reach backend API at ${apiBaseUrl}. Make sure the NestJS server is running.`,
    );
  }

  if (!response.ok) {
    throw new Error(`Unable to load user access context (${response.status})`);
  }

  return response.json() as Promise<MeResponse>;
};

export const getMeFromWorkspaceSession = async (
  accessToken?: string,
): Promise<MeResponse> =>
  apiRequest<MeResponse>('/me', accessToken ? { accessToken } : {});
