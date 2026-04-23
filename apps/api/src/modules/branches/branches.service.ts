import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import { AuthenticatedUser } from '../auth/decorators/current-user.decorator';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(currentUser: AuthenticatedUser) {
    return this.prisma.branch.findMany({
      where: { organizationId: currentUser.organizationId },
      orderBy: { createdAt: 'asc' },
    });
  }

  async findOne(currentUser: AuthenticatedUser, id: string) {
    const branch = await this.prisma.branch.findFirst({
      where: {
        id,
        organizationId: currentUser.organizationId,
      },
    });

    if (!branch) {
      throw new NotFoundException('Branch was not found');
    }

    return branch;
  }

  async create(currentUser: AuthenticatedUser, dto: CreateBranchDto) {
    await this.assertCodeAvailable(currentUser.organizationId, dto.code);

    return this.prisma.branch.create({
      data: {
        ...dto,
        organizationId: currentUser.organizationId,
        code: dto.code.toUpperCase(),
      },
    });
  }

  async update(currentUser: AuthenticatedUser, id: string, dto: UpdateBranchDto) {
    await this.findOne(currentUser, id);

    if (dto.code) {
      await this.assertCodeAvailable(
        currentUser.organizationId,
        dto.code,
        id,
      );
    }

    return this.prisma.branch.update({
      where: { id },
      data: {
        ...dto,
        code: dto.code?.toUpperCase(),
      },
    });
  }

  async remove(currentUser: AuthenticatedUser, id: string) {
    await this.findOne(currentUser, id);

    return this.prisma.branch.update({
      where: { id },
      data: { status: 'INACTIVE' },
    });
  }

  private async assertCodeAvailable(
    organizationId: string,
    code: string,
    currentBranchId?: string,
  ) {
    const branch = await this.prisma.branch.findFirst({
      where: {
        organizationId,
        code: code.toUpperCase(),
      },
      select: { id: true },
    });

    if (branch && branch.id !== currentBranchId) {
      throw new ConflictException('Branch code is already in use');
    }
  }
}
