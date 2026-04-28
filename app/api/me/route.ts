import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser, SupabaseAuthUser } from '@/lib/auth';

export async function GET(request: NextRequest) {
  try {
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);

    const localUser = await prisma.user.findFirst({
      where: {
        OR: [
          { supabaseUserId: authUser.id },
          ...(authUser.email ? [{ email: authUser.email }] : []),
        ],
      },
      select: {
        id: true,
        supabaseUserId: true,
        email: true,
        firstName: true,
        lastName: true,
        status: true,
        memberships: {
          where: { status: 'ACTIVE' },
          select: {
            id: true,
            organizationId: true,
            branchId: true,
            status: true,
            organization: {
              select: {
                id: true,
                name: true,
                slug: true,
              },
            },
            branch: {
              select: {
                id: true,
                name: true,
                code: true,
              },
            },
            role: {
              select: {
                id: true,
                key: true,
                name: true,
                rolePermissions: {
                  select: {
                    permission: {
                      select: {
                        key: true,
                        name: true,
                      },
                    },
                  },
                },
              },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    const memberships = localUser?.memberships ?? [];
    const prismaRoles = memberships.map((membership) => membership.role.key);
    const prismaPermissions = memberships.flatMap((membership) =>
      membership.role.rolePermissions.map(
        (rolePermission) => rolePermission.permission.key,
      ),
    );

    return NextResponse.json({
      user: {
        id: localUser?.id ?? null,
        supabaseUserId: authUser.id,
        email: localUser?.email ?? authUser.email,
        firstName: localUser?.firstName ?? null,
        lastName: localUser?.lastName ?? null,
        status: localUser?.status ?? null,
      },
      roles: [...new Set([...authUser.roles, ...prismaRoles])],
      permissions: [...new Set([...authUser.permissions, ...prismaPermissions])],
      memberships: memberships.map((membership) => ({
        id: membership.id,
        organizationId: membership.organizationId,
        branchId: membership.branchId,
        status: membership.status,
        organization: membership.organization,
        branch: membership.branch,
        role: {
          id: membership.role.id,
          key: membership.role.key,
          name: membership.role.name,
        },
        permissions: membership.role.rolePermissions.map(
          (rolePermission) => rolePermission.permission.key,
        ),
      })),
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 401 });
  }
}
