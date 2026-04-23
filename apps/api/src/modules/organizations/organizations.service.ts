import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { CreateOrganizationDto } from './dto/create-organization.dto';
import { UpdateOrganizationDto } from './dto/update-organization.dto';

const BASELINE_PERMISSIONS = [
  'organizations:read',
  'organizations:create',
  'organizations:update',
  'roles:read',
  'roles:create',
  'roles:update',
  'roles:permissions:update',
  'branches:read',
  'branches:create',
  'branches:update',
  'branches:delete',
  'users:read',
  'users:invite',
  'users:update',
];

@Injectable()
export class OrganizationsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(currentUser: AuthenticatedUser, dto: CreateOrganizationDto) {
    await this.assertSlugAvailable(dto.slug);

    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          name: dto.name,
          slug: dto.slug,
          legalName: dto.legalName,
          taxId: dto.taxId,
          baseCurrency: dto.baseCurrency,
          timezone: dto.timezone,
        },
      });

      const branch = await tx.branch.create({
        data: {
          organizationId: organization.id,
          name: 'Main Branch',
          code: 'MAIN',
        },
      });

      const [adminRole] = await Promise.all([
        tx.role.create({
          data: {
            organizationId: organization.id,
            name: 'Admin',
            key: 'admin',
            description: 'Full organization administration',
            isSystem: true,
          },
        }),
        tx.role.create({
          data: {
            organizationId: organization.id,
            name: 'User',
            key: 'user',
            description: 'Standard organization user',
            isSystem: true,
          },
        }),
      ]);

      const permissions = await Promise.all(
        BASELINE_PERMISSIONS.map((key) =>
          tx.permission.create({
            data: {
              organizationId: organization.id,
              key,
              name: key,
            },
          }),
        ),
      );

      await tx.rolePermission.createMany({
        data: permissions.map((permission) => ({
          roleId: adminRole.id,
          permissionId: permission.id,
        })),
      });

      await tx.membership.create({
        data: {
          organizationId: organization.id,
          userId: currentUser.id,
          branchId: branch.id,
          roleId: adminRole.id,
          status: 'ACTIVE',
        },
      });

      return {
        ...organization,
        defaultBranchId: branch.id,
      };
    });
  }

  async findCurrent(currentUser: AuthenticatedUser) {
    return this.findOne(currentUser, currentUser.organizationId);
  }

  async findOne(currentUser: AuthenticatedUser, id: string) {
    if (id !== currentUser.organizationId) {
      throw new NotFoundException('Organization was not found');
    }

    const organization = await this.prisma.organization.findFirst({
      where: { id: currentUser.organizationId },
      include: {
        branches: {
          orderBy: { createdAt: 'asc' },
        },
        roles: {
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    if (!organization) {
      throw new NotFoundException('Organization was not found');
    }

    return organization;
  }

  async update(
    currentUser: AuthenticatedUser,
    id: string,
    dto: UpdateOrganizationDto,
  ) {
    if (id !== currentUser.organizationId) {
      throw new NotFoundException('Organization was not found');
    }

    if (dto.slug) {
      await this.assertSlugAvailable(dto.slug, currentUser.organizationId);
    }

    return this.prisma.organization.update({
      where: { id: currentUser.organizationId },
      data: dto,
    });
  }

  private async assertSlugAvailable(slug: string, currentOrganizationId?: string) {
    const organization = await this.prisma.organization.findUnique({
      where: { slug },
      select: { id: true },
    });

    if (organization && organization.id !== currentOrganizationId) {
      throw new ConflictException('Organization slug is already in use');
    }
  }
}
