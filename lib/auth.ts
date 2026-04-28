type SupabaseUserResponse = {
  id: string;
  email?: string;
  app_metadata?: Record<string, unknown>;
  user_metadata?: Record<string, unknown>;
};

export type SupabaseAuthUser = {
  id: string;
  email: string | null;
  roles: string[];
  permissions: string[];
  metadata: {
    app: Record<string, unknown>;
    user: Record<string, unknown>;
  };
};

const normalizeList = (value: unknown): string[] => {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return typeof value === 'string' ? [value] : [];
};

export async function getSupabaseUser(token: string): Promise<SupabaseAuthUser> {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    throw new Error('Supabase auth is not configured');
  }

  const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      apikey: supabaseKey,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    throw new Error('Invalid Supabase token');
  }

  const supabaseUser = (await response.json()) as SupabaseUserResponse;
  const appMetadata = supabaseUser.app_metadata ?? {};
  const userMetadata = supabaseUser.user_metadata ?? {};

  return {
    id: supabaseUser.id,
    email: supabaseUser.email ?? null,
    roles: [
      ...normalizeList(appMetadata.role),
      ...normalizeList(appMetadata.roles),
      ...normalizeList(userMetadata.role),
      ...normalizeList(userMetadata.roles),
    ],
    permissions: [
      ...normalizeList(appMetadata.permission),
      ...normalizeList(appMetadata.permissions),
      ...normalizeList(userMetadata.permission),
      ...normalizeList(userMetadata.permissions),
    ],
    metadata: {
      app: appMetadata,
      user: userMetadata,
    },
  };
}

export function getBearerToken(headers: Headers): string | null {
  const authorization = headers.get('authorization');
  if (!authorization?.startsWith('Bearer ')) return null;
  return authorization.slice('Bearer '.length).trim();
}
