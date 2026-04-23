import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';

import { JwtAuthGuard, SupabaseAuthUser } from './auth/jwt-auth.guard';
import { PrismaService } from './prisma.service';

type RequestWithUser = {
  user: SupabaseAuthUser;
};

type AdminContext = {
  userId: string;
  organizationId: string;
};

@UseGuards(JwtAuthGuard)
@Controller('admin')
export class AdminController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('users')
  async listUsers(@Req() request: RequestWithUser) {
    const context = await this.requireAdminContext(request.user);

    return this.prisma.membership.findMany({
      where: { organizationId: context.organizationId },
      orderBy: { createdAt: 'asc' },
      select: this.membershipSelect(),
    });
  }

  @Post('users')
  async createUser(
    @Req() request: RequestWithUser,
    @Body()
    body: {
      email: string;
      firstName?: string;
      lastName?: string;
      roleId: string;
      branchId?: string | null;
    },
  ) {
    const context = await this.requireAdminContext(request.user);
    await this.assertRole(context.organizationId, body.roleId);

    if (body.branchId) {
      await this.assertBranch(context.organizationId, body.branchId);
    }

    const user = await this.prisma.user.upsert({
      where: { email: body.email },
      update: {
        firstName: body.firstName ?? undefined,
        lastName: body.lastName ?? undefined,
      },
      create: {
        email: body.email,
        firstName: body.firstName ?? 'Invited',
        lastName: body.lastName ?? 'User',
        status: 'INVITED',
      },
    });

    return this.prisma.membership.upsert({
      where: {
        organizationId_userId: {
          organizationId: context.organizationId,
          userId: user.id,
        },
      },
      update: {
        roleId: body.roleId,
        branchId: body.branchId,
        status: 'INVITED',
      },
      create: {
        organizationId: context.organizationId,
        userId: user.id,
        roleId: body.roleId,
        branchId: body.branchId,
        status: 'INVITED',
      },
      select: this.membershipSelect(),
    });
  }

  @Patch('users/:membershipId')
  async updateUser(
    @Req() request: RequestWithUser,
    @Param('membershipId') membershipId: string,
    @Body()
    body: {
      roleId?: string;
      branchId?: string | null;
      status?: 'ACTIVE' | 'INVITED' | 'SUSPENDED';
    },
  ) {
    const context = await this.requireAdminContext(request.user);
    await this.assertMembership(context.organizationId, membershipId);

    if (body.roleId) {
      await this.assertRole(context.organizationId, body.roleId);
    }

    if (body.branchId) {
      await this.assertBranch(context.organizationId, body.branchId);
    }

    return this.prisma.membership.update({
      where: { id: membershipId },
      data: {
        roleId: body.roleId,
        branchId: body.branchId,
        status: body.status,
      },
      select: this.membershipSelect(),
    });
  }

  @Delete('users/:membershipId')
  async deleteUser(
    @Req() request: RequestWithUser,
    @Param('membershipId') membershipId: string,
  ) {
    const context = await this.requireAdminContext(request.user);
    await this.assertMembership(context.organizationId, membershipId);

    return this.prisma.membership.update({
      where: { id: membershipId },
      data: { status: 'SUSPENDED' },
      select: this.membershipSelect(),
    });
  }

  @Get('roles')
  async listRoles(@Req() request: RequestWithUser) {
    const context = await this.requireAdminContext(request.user);

    return this.prisma.role.findMany({
      where: { organizationId: context.organizationId },
      orderBy: { createdAt: 'asc' },
      select: this.roleSelect(),
    });
  }

  @Post('roles')
  async createRole(
    @Req() request: RequestWithUser,
    @Body()
    body: {
      name: string;
      key: string;
      description?: string;
      permissions?: string[];
    },
  ) {
    const context = await this.requireAdminContext(request.user);

    const role = await this.prisma.role.create({
      data: {
        organizationId: context.organizationId,
        name: body.name,
        key: body.key,
        description: body.description,
      },
    });

    await this.replaceRolePermissions(
      context.organizationId,
      role.id,
      body.permissions ?? [],
    );

    return this.getRole(role.id);
  }

  @Patch('roles/:roleId')
  async updateRole(
    @Req() request: RequestWithUser,
    @Param('roleId') roleId: string,
    @Body()
    body: {
      name?: string;
      key?: string;
      description?: string;
      permissions?: string[];
    },
  ) {
    const context = await this.requireAdminContext(request.user);
    await this.assertRole(context.organizationId, roleId);

    await this.prisma.role.update({
      where: { id: roleId },
      data: {
        name: body.name,
        key: body.key,
        description: body.description,
      },
    });

    if (body.permissions) {
      await this.replaceRolePermissions(
        context.organizationId,
        roleId,
        body.permissions,
      );
    }

    return this.getRole(roleId);
  }

  @Delete('roles/:roleId')
  async deleteRole(
    @Req() request: RequestWithUser,
    @Param('roleId') roleId: string,
  ) {
    const context = await this.requireAdminContext(request.user);
    const role = await this.assertRole(context.organizationId, roleId);

    if (role.isSystem) {
      throw new ForbiddenException('System roles cannot be deleted');
    }

    await this.prisma.role.delete({ where: { id: roleId } });

    return { success: true };
  }

  @Get('branches')
  async listBranches(@Req() request: RequestWithUser) {
    const context = await this.requireAdminContext(request.user);

    return this.prisma.branch.findMany({
      where: { organizationId: context.organizationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  @Post('branches')
  async createBranch(
    @Req() request: RequestWithUser,
    @Body() body: { name: string; code: string },
  ) {
    const context = await this.requireAdminContext(request.user);

    return this.prisma.branch.create({
      data: {
        organizationId: context.organizationId,
        name: body.name,
        code: body.code.toUpperCase(),
      },
    });
  }

  @Patch('branches/:branchId')
  async updateBranch(
    @Req() request: RequestWithUser,
    @Param('branchId') branchId: string,
    @Body()
    body: {
      name?: string;
      code?: string;
      status?: 'ACTIVE' | 'INACTIVE';
    },
  ) {
    const context = await this.requireAdminContext(request.user);
    await this.assertBranch(context.organizationId, branchId);

    return this.prisma.branch.update({
      where: { id: branchId },
      data: {
        name: body.name,
        code: body.code?.toUpperCase(),
        status: body.status,
      },
    });
  }

  @Delete('branches/:branchId')
  async deleteBranch(
    @Req() request: RequestWithUser,
    @Param('branchId') branchId: string,
  ) {
    const context = await this.requireAdminContext(request.user);
    await this.assertBranch(context.organizationId, branchId);

    return this.prisma.branch.update({
      where: { id: branchId },
      data: { status: 'INACTIVE' },
    });
  }

  private async requireAdminContext(
    authUser: SupabaseAuthUser,
  ): Promise<AdminContext> {
    const user = await this.prisma.user.findFirst({
      where: {
        OR: [
          { supabaseUserId: authUser.id },
          ...(authUser.email ? [{ email: authUser.email }] : []),
        ],
      },
      select: {
        id: true,
        memberships: {
          where: { status: 'ACTIVE' },
          select: {
            organizationId: true,
            role: { select: { key: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    const membership = user?.memberships[0];

    if (!user || !membership) {
      throw new ForbiddenException('Active organization membership required');
    }

    if (!['admin', 'owner'].includes(membership.role.key)) {
      throw new ForbiddenException('Admin access required');
    }

    return {
      userId: user.id,
      organizationId: membership.organizationId,
    };
  }

  private async assertMembership(organizationId: string, membershipId: string) {
    const membership = await this.prisma.membership.findFirst({
      where: { id: membershipId, organizationId },
      select: { id: true },
    });

    if (!membership) {
      throw new NotFoundException('Membership was not found');
    }
  }

  private async assertBranch(organizationId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, organizationId },
      select: { id: true },
    });

    if (!branch) {
      throw new NotFoundException('Branch was not found');
    }
  }

  private async assertRole(organizationId: string, roleId: string) {
    const role = await this.prisma.role.findFirst({
      where: { id: roleId, organizationId },
    });

    if (!role) {
      throw new NotFoundException('Role was not found');
    }

    return role;
  }

  private async getRole(roleId: string) {
    return this.prisma.role.findUnique({
      where: { id: roleId },
      select: this.roleSelect(),
    });
  }

  private async replaceRolePermissions(
    organizationId: string,
    roleId: string,
    permissionKeys: string[],
  ) {
    const permissions = await Promise.all(
      permissionKeys.map((key) =>
        this.prisma.permission.upsert({
          where: {
            organizationId_key: {
              organizationId,
              key,
            },
          },
          create: { organizationId, key, name: key },
          update: {},
          select: { id: true },
        }),
      ),
    );

    await this.prisma.rolePermission.deleteMany({ where: { roleId } });

    if (permissions.length) {
      await this.prisma.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId,
          permissionId: permission.id,
        })),
      });
    }
  }

  private membershipSelect() {
    return {
      id: true,
      status: true,
      organizationId: true,
      branchId: true,
      user: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          status: true,
        },
      },
      branch: {
        select: {
          id: true,
          name: true,
          code: true,
          status: true,
        },
      },
      role: {
        select: {
          id: true,
          key: true,
          name: true,
          rolePermissions: {
            select: {
              permission: { select: { key: true, name: true } },
            },
          },
        },
      },
    } as const;
  }

  private roleSelect() {
    return {
      id: true,
      name: true,
      key: true,
      description: true,
      isSystem: true,
      rolePermissions: {
        select: {
          permission: { select: { id: true, key: true, name: true } },
        },
      },
    } as const;
  }
}
