import { Controller, Get, Req, UseGuards } from '@nestjs/common';

import { JwtAuthGuard, SupabaseAuthUser } from './auth/jwt-auth.guard';
import { PrismaService } from './prisma.service';

type RequestWithUser = {
  user: SupabaseAuthUser;
};

@Controller('me')
export class MeController {
  constructor(private readonly prisma: PrismaService) {}

  @UseGuards(JwtAuthGuard)
  @Get()
  async findMe(@Req() request: RequestWithUser) {
    const authUser = request.user;
    const localUser = await this.prisma.user.findFirst({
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

    return {
      user: {
        id: localUser?.id ?? null,
        supabaseUserId: authUser.id,
        email: localUser?.email ?? authUser.email,
        firstName: localUser?.firstName ?? null,
        lastName: localUser?.lastName ?? null,
        status: localUser?.status ?? null,
      },
      roles: [...new Set([...authUser.roles, ...prismaRoles])],
      permissions: [
        ...new Set([...authUser.permissions, ...prismaPermissions]),
      ],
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
    };
  }
}
