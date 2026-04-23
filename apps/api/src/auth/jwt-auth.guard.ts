import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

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

type RequestWithUser = {
  headers: Record<string, string | string[] | undefined>;
  user?: SupabaseAuthUser;
};

const normalizeList = (value: unknown): string[] => {
  if (!value) {
    return [];
  }

  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }

  return typeof value === 'string' ? [value] : [];
};

@Injectable()
export class JwtAuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const token = this.getBearerToken(request);

    if (!token) {
      throw new UnauthorizedException('Bearer token is required');
    }

    const supabaseUser = await this.getSupabaseUser(token);
    const appMetadata = supabaseUser.app_metadata ?? {};
    const userMetadata = supabaseUser.user_metadata ?? {};

    request.user = {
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

    return true;
  }

  private getBearerToken(request: RequestWithUser) {
    const authorization = request.headers.authorization;
    const header = Array.isArray(authorization)
      ? authorization[0]
      : authorization;

    if (!header?.startsWith('Bearer ')) {
      return null;
    }

    return header.slice('Bearer '.length).trim();
  }

  private async getSupabaseUser(token: string): Promise<SupabaseUserResponse> {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey =
      process.env.SUPABASE_PUBLISHABLE_KEY ??
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

    if (!supabaseUrl || !supabaseKey) {
      throw new UnauthorizedException('Supabase auth is not configured');
    }

    const response = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      throw new UnauthorizedException('Invalid Supabase token');
    }

    return response.json() as Promise<SupabaseUserResponse>;
  }
}
