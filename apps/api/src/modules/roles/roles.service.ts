import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { AssignPermissionsDto } from './dto/assign-permissions.dto';
import { CreateRoleDto } from './dto/create-role.dto';
import { UpdateRoleDto } from './dto/update-role.dto';

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(currentUser: AuthenticatedUser) {
    return this.prisma.role.findMany({
      where: { organizationId: currentUser.organizationId },
      include: this.roleInclude(),
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(currentUser: AuthenticatedUser, dto: CreateRoleDto) {
    await this.assertRoleKeyAvailable(currentUser.organizationId, dto.key);

    return this.prisma.$transaction(async (tx) => {
      const role = await tx.role.create({
        data: {
          organizationId: currentUser.organizationId,
          name: dto.name,
          key: dto.key,
          description: dto.description,
          isSystem: false,
        },
      });

      if (dto.permissionKeys?.length) {
        const permissions = await this.ensurePermissions(
          tx,
          currentUser.organizationId,
          dto.permissionKeys,
        );

        await tx.rolePermission.createMany({
          data: permissions.map((permission) => ({
            roleId: role.id,
            permissionId: permission.id,
          })),
        });
      }

      return tx.role.findUnique({
        where: { id: role.id },
        include: this.roleInclude(),
      });
    });
  }

  async update(currentUser: AuthenticatedUser, id: string, dto: UpdateRoleDto) {
    const role = await this.findRoleOrThrow(currentUser.organizationId, id);

    if (role.isSystem && dto.key && dto.key !== role.key) {
      throw new BadRequestException('System role keys cannot be changed');
    }

    if (dto.key && dto.key !== role.key) {
      await this.assertRoleKeyAvailable(currentUser.organizationId, dto.key);
    }

    return this.prisma.$transaction(async (tx) => {
      await tx.role.update({
        where: { id: role.id },
        data: {
          name: dto.name,
          key: dto.key,
          description: dto.description,
        },
      });

      if (dto.permissionKeys) {
        await this.replacePermissions(
          tx,
          currentUser.organizationId,
          role.id,
          dto.permissionKeys,
        );
      }

      return tx.role.findUnique({
        where: { id: role.id },
        include: this.roleInclude(),
      });
    });
  }

  async assignPermissions(
    currentUser: AuthenticatedUser,
    id: string,
    dto: AssignPermissionsDto,
  ) {
    const role = await this.findRoleOrThrow(currentUser.organizationId, id);

    await this.prisma.$transaction((tx) =>
      this.replacePermissions(
        tx,
        currentUser.organizationId,
        role.id,
        dto.permissionKeys,
      ),
    );

    return this.prisma.role.findUnique({
      where: { id: role.id },
      include: this.roleInclude(),
    });
  }

  private async findRoleOrThrow(organizationId: string, roleId: string) {
    const role = await this.prisma.role.findFirst({
      where: { id: roleId, organizationId },
    });

    if (!role) {
      throw new NotFoundException('Role was not found');
    }

    return role;
  }

  private async assertRoleKeyAvailable(organizationId: string, key: string) {
    const role = await this.prisma.role.findFirst({
      where: { organizationId, key },
      select: { id: true },
    });

    if (role) {
      throw new ConflictException('Role key is already in use');
    }
  }

  private async replacePermissions(
    tx: PermissionTransaction,
    organizationId: string,
    roleId: string,
    permissionKeys: string[],
  ) {
    const permissions = await this.ensurePermissions(
      tx,
      organizationId,
      permissionKeys,
    );

    await tx.rolePermission.deleteMany({ where: { roleId } });

    if (permissions.length) {
      await tx.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId,
          permissionId: permission.id,
        })),
      });
    }
  }

  private async ensurePermissions(
    tx: PermissionTransaction,
    organizationId: string,
    permissionKeys: string[],
  ) {
    return Promise.all(
      permissionKeys.map((key) =>
        tx.permission.upsert({
          where: {
            organizationId_key: {
              organizationId,
              key,
            },
          },
          create: {
            organizationId,
            key,
            name: key,
          },
          update: {},
          select: { id: true },
        }),
      ),
    );
  }

  private roleInclude() {
    return {
      rolePermissions: {
        include: {
          permission: true,
        },
        orderBy: {
          permission: {
            key: 'asc',
          },
        },
      },
    } as const;
  }
}

type PermissionTransaction = {
  permission: {
    upsert(args: unknown): Promise<{ id: string }>;
  };
  rolePermission: {
    deleteMany(args: unknown): Promise<unknown>;
    createMany(args: unknown): Promise<unknown>;
  };
};
