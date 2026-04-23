import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AccountCategory, AccountStatus, Prisma, VoucherStatus } from '@prisma/client';

import { JwtAuthGuard, SupabaseAuthUser } from './auth/jwt-auth.guard';
import { PrismaService } from './prisma.service';

type RequestWithUser = {
  user: SupabaseAuthUser;
};

type BalanceSheetContext = {
  organizationId: string;
  roleKey: string;
  userId: string;
};

type BalanceSheetFilters = {
  asOf?: string;
};

type BalanceSheetLine = {
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
};

type BalanceSheetRow = {
  accountId: string | null;
  accountCode: string;
  accountName: string;
  status: AccountStatus | 'SYSTEM';
  amount: string;
  isSystemRow?: boolean;
};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

@UseGuards(JwtAuthGuard)
@Controller('balance-sheet')
export class BalanceSheetController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async getBalanceSheet(
    @Req() request: RequestWithUser,
    @Query() query: BalanceSheetFilters,
  ) {
    const context = await this.requireBalanceSheetContext(request.user);
    this.requireAdminCapability(context);

    const filters = this.validateFilters(query);
    const balanceAccounts = await this.prisma.account.findMany({
      where: {
        organizationId: context.organizationId,
        isPostable: true,
        category: {
          in: [
            AccountCategory.ASSET,
            AccountCategory.LIABILITY,
            AccountCategory.EQUITY,
          ],
        },
      },
      orderBy: [{ code: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        category: true,
        status: true,
        voucherLines: {
          where: {
            voucher: {
              organizationId: context.organizationId,
              status: VoucherStatus.POSTED,
              voucherDate: { lt: filters.toExclusive },
            },
          },
          select: {
            debit: true,
            credit: true,
          },
        },
      },
    });

    const earningsAccounts = await this.prisma.account.findMany({
      where: {
        organizationId: context.organizationId,
        isPostable: true,
        category: { in: [AccountCategory.INCOME, AccountCategory.EXPENSE] },
      },
      select: {
        category: true,
        voucherLines: {
          where: {
            voucher: {
              organizationId: context.organizationId,
              status: VoucherStatus.POSTED,
              voucherDate: { lt: filters.toExclusive },
            },
          },
          select: {
            debit: true,
            credit: true,
          },
        },
      },
    });

    let totalAssets = new Prisma.Decimal(0);
    let totalLiabilities = new Prisma.Decimal(0);
    let totalEquity = new Prisma.Decimal(0);

    const assetRows: BalanceSheetRow[] = [];
    const liabilityRows: BalanceSheetRow[] = [];
    const equityRows: BalanceSheetRow[] = [];

    for (const account of balanceAccounts) {
      const amount = this.sumBalanceAmount(account.category, account.voucherLines);

      if (amount.isZero()) {
        continue;
      }

      const row = {
        accountId: account.id,
        accountCode: account.code,
        accountName: account.name,
        status: account.status,
        amount: amount.toFixed(2),
      };

      if (account.category === AccountCategory.ASSET) {
        totalAssets = totalAssets.plus(amount);
        assetRows.push(row);
      } else if (account.category === AccountCategory.LIABILITY) {
        totalLiabilities = totalLiabilities.plus(amount);
        liabilityRows.push(row);
      } else {
        totalEquity = totalEquity.plus(amount);
        equityRows.push(row);
      }
    }

    const currentEarnings = this.sumCurrentEarnings(earningsAccounts);

    if (!currentEarnings.isZero()) {
      totalEquity = totalEquity.plus(currentEarnings);
      equityRows.push({
        accountId: null,
        accountCode: 'SYSTEM-CURRENT-EARNINGS',
        accountName: 'Current Earnings',
        status: 'SYSTEM',
        amount: currentEarnings.toFixed(2),
        isSystemRow: true,
      });
    }

    const totalLiabilitiesAndEquity = totalLiabilities.plus(totalEquity);
    const difference = totalAssets.minus(totalLiabilitiesAndEquity).abs();

    return {
      filters: {
        asOf: filters.asOf,
      },
      summary: {
        totalAssets: totalAssets.toFixed(2),
        totalLiabilities: totalLiabilities.toFixed(2),
        totalEquity: totalEquity.toFixed(2),
        totalLiabilitiesAndEquity: totalLiabilitiesAndEquity.toFixed(2),
        difference: difference.toFixed(2),
        isBalanced: difference.isZero(),
      },
      assets: {
        total: totalAssets.toFixed(2),
        rows: assetRows,
      },
      liabilities: {
        total: totalLiabilities.toFixed(2),
        rows: liabilityRows,
      },
      equity: {
        total: totalEquity.toFixed(2),
        rows: equityRows,
      },
    };
  }

  private async requireBalanceSheetContext(
    authUser: SupabaseAuthUser,
  ): Promise<BalanceSheetContext> {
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

  private requireAdminCapability(context: BalanceSheetContext) {
    if (!['admin', 'owner'].includes(context.roleKey)) {
      throw new ForbiddenException('Admin access required');
    }
  }

  private validateFilters(query: BalanceSheetFilters) {
    if (!query.asOf || !datePattern.test(query.asOf)) {
      throw new BadRequestException('As-of date is required');
    }

    const asOfStart = this.toUtcStart(query.asOf);

    return {
      asOf: query.asOf,
      toExclusive: new Date(asOfStart.getTime() + 24 * 60 * 60 * 1000),
    };
  }

  private toUtcStart(value: string) {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    if (
      Number.isNaN(date.getTime()) ||
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      throw new BadRequestException('As-of date is invalid');
    }

    return date;
  }

  private sumBalanceAmount(category: AccountCategory, lines: BalanceSheetLine[]) {
    return lines.reduce((total, line) => {
      const movement =
        category === AccountCategory.ASSET
          ? line.debit.minus(line.credit)
          : line.credit.minus(line.debit);

      return total.plus(movement);
    }, new Prisma.Decimal(0));
  }

  private sumCurrentEarnings(
    accounts: Array<{
      category: AccountCategory;
      voucherLines: BalanceSheetLine[];
    }>,
  ) {
    return accounts.reduce((total, account) => {
      const amount = account.voucherLines.reduce((accountTotal, line) => {
        const movement =
          account.category === AccountCategory.INCOME
            ? line.credit.minus(line.debit)
            : line.debit.minus(line.credit);

        return accountTotal.plus(movement);
      }, new Prisma.Decimal(0));

      return account.category === AccountCategory.INCOME
        ? total.plus(amount)
        : total.minus(amount);
    }, new Prisma.Decimal(0));
  }
}
