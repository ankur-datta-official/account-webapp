import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { AuthService } from '../auth/auth.service';
import { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { PrismaService } from '../../database/prisma.service';
import { InviteUserDto } from './dto/invite-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  async findAll(currentUser: AuthenticatedUser) {
    const memberships = await this.prisma.membership.findMany({
      where: {
        organizationId: currentUser.organizationId,
      },
      include: this.membershipInclude(),
      orderBy: { createdAt: 'asc' },
    });

    return memberships.map((membership) => this.serializeMembership(membership));
  }

  async findOne(currentUser: AuthenticatedUser, id: string) {
    const membership = await this.prisma.membership.findFirst({
      where: {
        organizationId: currentUser.organizationId,
        OR: [{ id }, { userId: id }],
      },
      include: this.membershipInclude(),
    });

    if (!membership) {
      throw new NotFoundException('User was not found in this organization');
    }

    return this.serializeMembership(membership);
  }

  async invite(currentUser: AuthenticatedUser, dto: InviteUserDto) {
    await this.assertRoleInOrganization(currentUser.organizationId, dto.roleId);

    if (dto.branchId) {
      await this.assertBranchInOrganization(
        currentUser.organizationId,
        dto.branchId,
      );
    }

    const email = dto.email.toLowerCase();
    const existingUser = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });

    if (existingUser) {
      const existingMembership = await this.prisma.membership.findFirst({
        where: {
          organizationId: currentUser.organizationId,
          userId: existingUser.id,
        },
        select: { id: true },
      });

      if (existingMembership) {
        throw new ConflictException('User already belongs to this organization');
      }
    }

    const membership = await this.prisma.$transaction(async (tx) => {
      const user =
        existingUser ??
        (await tx.user.create({
          data: {
            email,
            firstName: dto.firstName ?? 'Invited',
            lastName: dto.lastName ?? 'User',
            passwordHash: await this.authService.createInvitePasswordHash(),
            status: 'INVITED',
          },
          select: { id: true },
        }));

      return tx.membership.create({
        data: {
          organizationId: currentUser.organizationId,
          userId: user.id,
          branchId: dto.branchId,
          roleId: dto.roleId,
          status: 'INVITED',
        },
        include: this.membershipInclude(),
      });
    });

    return this.serializeMembership(membership);
  }

  async update(currentUser: AuthenticatedUser, id: string, dto: UpdateUserDto) {
    const membership = await this.prisma.membership.findFirst({
      where: {
        organizationId: currentUser.organizationId,
        OR: [{ id }, { userId: id }],
      },
      select: { id: true },
    });

    if (!membership) {
      throw new NotFoundException('User was not found in this organization');
    }

    if (dto.roleId) {
      await this.assertRoleInOrganization(currentUser.organizationId, dto.roleId);
    }

    if (dto.branchId) {
      await this.assertBranchInOrganization(
        currentUser.organizationId,
        dto.branchId,
      );
    }

    const updatedMembership = await this.prisma.membership.update({
      where: { id: membership.id },
      data: {
        roleId: dto.roleId,
        branchId: dto.branchId,
        status: dto.status,
      },
      include: this.membershipInclude(),
    });

    return this.serializeMembership(updatedMembership);
  }

  private async assertRoleInOrganization(organizationId: string, roleId: string) {
    const role = await this.prisma.role.findFirst({
      where: {
        id: roleId,
        organizationId,
      },
      select: { id: true },
    });

    if (!role) {
      throw new BadRequestException('Role does not belong to this organization');
    }
  }

  private async assertBranchInOrganization(
    organizationId: string,
    branchId: string,
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: {
        id: branchId,
        organizationId,
      },
      select: { id: true },
    });

    if (!branch) {
      throw new BadRequestException('Branch does not belong to this organization');
    }
  }

  private membershipInclude() {
    return {
      user: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          status: true,
          createdAt: true,
          updatedAt: true,
        },
      },
      role: {
        select: {
          id: true,
          key: true,
          name: true,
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
    } as const;
  }

  private serializeMembership(membership: {
    id: string;
    organizationId: string;
    userId: string;
    branchId: string | null;
    roleId: string;
    status: string;
    createdAt: Date;
    updatedAt: Date;
    user: unknown;
    role: unknown;
    branch: unknown;
  }) {
    return {
      id: membership.id,
      organizationId: membership.organizationId,
      userId: membership.userId,
      branchId: membership.branchId,
      roleId: membership.roleId,
      status: membership.status,
      user: membership.user,
      role: membership.role,
      branch: membership.branch,
      createdAt: membership.createdAt,
      updatedAt: membership.updatedAt,
    };
  }
}
