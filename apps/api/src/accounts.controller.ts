import {
  BadRequestException,
  Body,
  Controller,
  ConflictException,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  AccountCategory,
  AccountStatus,
  NormalBalance,
  Prisma,
} from '@prisma/client';

import { JwtAuthGuard, SupabaseAuthUser } from './auth/jwt-auth.guard';
import { PrismaService } from './prisma.service';

type RequestWithUser = {
  user: SupabaseAuthUser;
};

type AccountContext = {
  organizationId: string;
  roleKey: string;
  userId: string;
};

type AccountBody = {
  code?: string;
  name?: string;
  category?: AccountCategory;
  parentId?: string | null;
  normalBalance?: NormalBalance;
  isPostable?: boolean;
  status?: AccountStatus;
};

const accountCategories = Object.values(AccountCategory);
const normalBalances = Object.values(NormalBalance);
const accountStatuses = Object.values(AccountStatus);
const normalizeAccountName = (value: string) => value.trim().toLowerCase();

const defaultRootGroups: Array<{
  category: AccountCategory;
  codeCandidates: string[];
  name: string;
  normalBalance: NormalBalance;
}> = [
  {
    category: AccountCategory.ASSET,
    codeCandidates: ['1000', '1000R', 'ASSET'],
    name: 'Assets',
    normalBalance: NormalBalance.DEBIT,
  },
  {
    category: AccountCategory.LIABILITY,
    codeCandidates: ['2000', '2000R', 'LIABILITY'],
    name: 'Liabilities',
    normalBalance: NormalBalance.CREDIT,
  },
  {
    category: AccountCategory.EQUITY,
    codeCandidates: ['3000', '3000R', 'EQUITY'],
    name: 'Equity',
    normalBalance: NormalBalance.CREDIT,
  },
  {
    category: AccountCategory.INCOME,
    codeCandidates: ['4000', '4000R', 'INCOME'],
    name: 'Income',
    normalBalance: NormalBalance.CREDIT,
  },
  {
    category: AccountCategory.EXPENSE,
    codeCandidates: ['5000', '5000R', 'EXPENSE'],
    name: 'Expense',
    normalBalance: NormalBalance.DEBIT,
  },
];

@UseGuards(JwtAuthGuard)
@Controller('accounts')
export class AccountsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listAccounts(@Req() request: RequestWithUser) {
    const context = await this.requireAccountContext(request.user);

    return this.prisma.account.findMany({
      where: { organizationId: context.organizationId },
      orderBy: [{ code: 'asc' }, { name: 'asc' }],
      select: this.accountSelect(),
    });
  }

  @Post('bootstrap')
  async bootstrapAccounts(@Req() request: RequestWithUser) {
    const context = await this.requireAccountContext(request.user);
    this.requireAdminCapability(context);

    await this.ensureDefaultRootGroups(context.organizationId);

    return this.prisma.account.findMany({
      where: { organizationId: context.organizationId },
      orderBy: [{ code: 'asc' }, { name: 'asc' }],
      select: this.accountSelect(),
    });
  }

  @Post()
  async createAccount(
    @Req() request: RequestWithUser,
    @Body() body: AccountBody,
  ) {
    const context = await this.requireAccountContext(request.user);
    this.requireAdminCapability(context);

    const data = await this.validateAccountBody(context.organizationId, body, {
      requireAll: true,
    });

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (data.parentId) {
          await tx.account.update({
            where: { id: data.parentId },
            data: { isPostable: false },
          });
        }

        return tx.account.create({
          data: {
            organizationId: context.organizationId,
            code: data.code!,
            name: data.name!,
            category: data.category!,
            parentId: data.parentId,
            normalBalance: data.normalBalance!,
            isPostable: data.isPostable,
            status: data.status,
          },
          select: this.accountSelect(),
        });
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Account code must be unique');
      }

      throw error;
    }
  }

  @Patch(':id')
  async updateAccount(
    @Req() request: RequestWithUser,
    @Param('id') id: string,
    @Body() body: AccountBody,
  ) {
    const context = await this.requireAccountContext(request.user);
    this.requireAdminCapability(context);

    await this.assertAccount(context.organizationId, id);
    const data = await this.validateAccountBody(context.organizationId, body, {
      accountId: id,
      requireAll: false,
    });

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (data.parentId) {
          await tx.account.update({
            where: { id: data.parentId },
            data: { isPostable: false },
          });
        }

        return tx.account.update({
          where: { id },
          data,
          select: this.accountSelect(),
        });
      });
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Account code must be unique');
      }

      throw error;
    }
  }

  private async requireAccountContext(
    authUser: SupabaseAuthUser,
  ): Promise<AccountContext> {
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

    return {
      organizationId: membership.organizationId,
      roleKey: membership.role.key,
      userId: user.id,
    };
  }

  private requireAdminCapability(context: AccountContext) {
    if (!['admin', 'owner'].includes(context.roleKey)) {
      throw new ForbiddenException('Admin access required');
    }
  }

  private async validateAccountBody(
    organizationId: string,
    body: AccountBody,
    options: { accountId?: string; requireAll: boolean },
  ) {
    const data: {
      code?: string;
      name?: string;
      category?: AccountCategory;
      parentId?: string | null;
      normalBalance?: NormalBalance;
      isPostable?: boolean;
      status?: AccountStatus;
    } = {};

    if (options.requireAll && !body.code) {
      throw new BadRequestException('Account code is required');
    }

    if (body.code !== undefined) {
      data.code = body.code.trim();

      if (!data.code) {
        throw new BadRequestException('Account code is required');
      }

      const existing = await this.prisma.account.findFirst({
        where: {
          organizationId,
          code: data.code,
          ...(options.accountId ? { id: { not: options.accountId } } : {}),
        },
        select: { id: true },
      });

      if (existing) {
        throw new ConflictException('Account code must be unique');
      }
    }

    if (options.requireAll && !body.name) {
      throw new BadRequestException('Account name is required');
    }

    if (body.name !== undefined) {
      data.name = body.name.trim();

      if (!data.name) {
        throw new BadRequestException('Account name is required');
      }
    }

    if (options.requireAll && !body.category) {
      throw new BadRequestException('Account category is required');
    }

    if (body.category !== undefined) {
      if (!accountCategories.includes(body.category)) {
        throw new BadRequestException('Invalid account category');
      }

      data.category = body.category;
    }

    if (options.requireAll && !body.normalBalance) {
      throw new BadRequestException('Normal balance is required');
    }

    if (body.normalBalance !== undefined) {
      if (!normalBalances.includes(body.normalBalance)) {
        throw new BadRequestException('Invalid normal balance');
      }

      data.normalBalance = body.normalBalance;
    }

    if (body.status !== undefined) {
      if (!accountStatuses.includes(body.status)) {
        throw new BadRequestException('Invalid account status');
      }

      data.status = body.status;
    } else if (options.requireAll) {
      data.status = AccountStatus.ACTIVE;
    }

    if (body.isPostable !== undefined) {
      data.isPostable = Boolean(body.isPostable);
    } else if (options.requireAll) {
      data.isPostable = true;
    }

    if (body.parentId !== undefined) {
      if (body.parentId === options.accountId) {
        throw new BadRequestException('An account cannot be its own parent');
      }

      data.parentId = body.parentId || null;

      if (data.parentId) {
        const parent = await this.prisma.account.findFirst({
          where: { id: data.parentId, organizationId },
          select: { id: true, category: true, status: true },
        });

        if (!parent) {
          throw new NotFoundException('Account was not found');
        }

        if (parent.status === AccountStatus.INACTIVE) {
          throw new BadRequestException('Parent account must be active');
        }

        let effectiveCategory: AccountCategory | undefined = data.category;

        if (!effectiveCategory && options.accountId) {
          const current = await this.prisma.account.findFirst({
            where: { id: options.accountId, organizationId },
            select: { category: true },
          });

          effectiveCategory = current?.category;
        }

        if (!effectiveCategory) {
          throw new BadRequestException('Account category is required');
        }

        if (parent.category !== effectiveCategory) {
          throw new BadRequestException('Parent account category must match');
        }

        if (options.accountId) {
          await this.assertNoHierarchyCycle(
            organizationId,
            options.accountId,
            data.parentId,
          );
        }
      }
    }

    if (options.accountId && body.isPostable === true) {
      const childCount = await this.prisma.account.count({
        where: { organizationId, parentId: options.accountId },
      });

      if (childCount) {
        throw new BadRequestException('Accounts with children cannot be postable');
      }
    }

    if (options.accountId && body.status === AccountStatus.INACTIVE) {
      const activeChildCount = await this.prisma.account.count({
        where: {
          organizationId,
          parentId: options.accountId,
          status: AccountStatus.ACTIVE,
        },
      });

      if (activeChildCount) {
        throw new BadRequestException('Deactivate child accounts first');
      }
    }

    return data;
  }

  private async assertNoHierarchyCycle(
    organizationId: string,
    accountId: string,
    parentId: string,
  ) {
    let cursor: string | null = parentId;

    while (cursor) {
      if (cursor === accountId) {
        throw new BadRequestException('Account hierarchy cannot contain a cycle');
      }

      const account: { parentId: string | null } | null =
        await this.prisma.account.findFirst({
        where: { id: cursor, organizationId },
        select: { parentId: true },
      });

      cursor = account?.parentId ?? null;
    }
  }

  private async assertAccount(organizationId: string, id: string) {
    const account = await this.prisma.account.findFirst({
      where: { id, organizationId },
      select: { id: true },
    });

    if (!account) {
      throw new NotFoundException('Account was not found');
    }
  }

  private async ensureDefaultRootGroups(organizationId: string) {
    await this.prisma.$transaction(async (tx) => {
      const existingAccounts = await tx.account.findMany({
        where: { organizationId },
        select: {
          id: true,
          code: true,
          name: true,
          parentId: true,
        },
      });
      const existingCodes = new Set(
        existingAccounts.map((account) => account.code),
      );

      for (const group of defaultRootGroups) {
        const existingRoot = existingAccounts.find(
          (account) =>
            !account.parentId &&
            normalizeAccountName(account.name) ===
              normalizeAccountName(group.name),
        );

        if (existingRoot) {
          await tx.account.update({
            where: { id: existingRoot.id },
            data: {
              category: group.category,
              normalBalance: group.normalBalance,
              isPostable: false,
              status: AccountStatus.ACTIVE,
            },
          });
          continue;
        }

        const code = this.getAvailableDefaultRootCode(
          group.category,
          group.codeCandidates,
          existingCodes,
        );

        existingCodes.add(code);

        await tx.account.create({
          data: {
            organizationId,
            parentId: null,
            code,
            name: group.name,
            category: group.category,
            normalBalance: group.normalBalance,
            isPostable: false,
            status: AccountStatus.ACTIVE,
          },
        });
      }
    });
  }

  private getAvailableDefaultRootCode(
    category: AccountCategory,
    codeCandidates: string[],
    existingCodes: Set<string>,
  ) {
    const candidate = codeCandidates.find((code) => !existingCodes.has(code));

    if (candidate) {
      return candidate;
    }

    let suffix = 1;
    let generatedCode = `${category}_ROOT`;

    while (existingCodes.has(generatedCode)) {
      suffix += 1;
      generatedCode = `${category}_ROOT_${suffix}`;
    }

    return generatedCode;
  }

  private isUniqueConstraintError(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }

  private accountSelect() {
    return {
      id: true,
      organizationId: true,
      parentId: true,
      code: true,
      name: true,
      category: true,
      normalBalance: true,
      isPostable: true,
      status: true,
      parent: {
        select: {
          id: true,
          code: true,
          name: true,
        },
      },
      createdAt: true,
      updatedAt: true,
    } as const;
  }
}
