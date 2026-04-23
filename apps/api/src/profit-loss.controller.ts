import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AccountCategory, Prisma, VoucherStatus } from '@prisma/client';

import { JwtAuthGuard, SupabaseAuthUser } from './auth/jwt-auth.guard';
import { PrismaService } from './prisma.service';

type RequestWithUser = {
  user: SupabaseAuthUser;
};

type ProfitLossContext = {
  organizationId: string;
  roleKey: string;
  userId: string;
};

type ProfitLossFilters = {
  from?: string;
  to?: string;
};

type ProfitLossLine = {
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
};

type ProfitLossResultType = 'PROFIT' | 'LOSS' | 'BREAK_EVEN';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

@UseGuards(JwtAuthGuard)
@Controller('profit-loss')
export class ProfitLossController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async getProfitLoss(
    @Req() request: RequestWithUser,
    @Query() query: ProfitLossFilters,
  ) {
    const context = await this.requireProfitLossContext(request.user);
    this.requireAdminCapability(context);

    const filters = this.validateFilters(query);
    const accounts = await this.prisma.account.findMany({
      where: {
        organizationId: context.organizationId,
        isPostable: true,
        category: { in: [AccountCategory.INCOME, AccountCategory.EXPENSE] },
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
              voucherDate: {
                gte: filters.fromStart,
                lt: filters.toExclusive,
              },
            },
          },
          select: {
            debit: true,
            credit: true,
          },
        },
      },
    });

    let totalIncome = new Prisma.Decimal(0);
    let totalExpense = new Prisma.Decimal(0);

    const incomeRows = [];
    const expenseRows = [];

    for (const account of accounts) {
      const amount = this.sumAmount(account.category, account.voucherLines);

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

      if (account.category === AccountCategory.INCOME) {
        totalIncome = totalIncome.plus(amount);
        incomeRows.push(row);
      } else {
        totalExpense = totalExpense.plus(amount);
        expenseRows.push(row);
      }
    }

    const net = totalIncome.minus(totalExpense);

    return {
      filters: {
        from: filters.from,
        to: filters.to,
      },
      summary: {
        totalIncome: totalIncome.toFixed(2),
        totalExpense: totalExpense.toFixed(2),
        netAmount: net.abs().toFixed(2),
        resultType: this.getResultType(net),
      },
      income: {
        total: totalIncome.toFixed(2),
        rows: incomeRows,
      },
      expense: {
        total: totalExpense.toFixed(2),
        rows: expenseRows,
      },
    };
  }

  private async requireProfitLossContext(
    authUser: SupabaseAuthUser,
  ): Promise<ProfitLossContext> {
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

  private requireAdminCapability(context: ProfitLossContext) {
    if (!['admin', 'owner'].includes(context.roleKey)) {
      throw new ForbiddenException('Admin access required');
    }
  }

  private validateFilters(query: ProfitLossFilters) {
    if (!query.from || !datePattern.test(query.from)) {
      throw new BadRequestException('From date is required');
    }

    if (!query.to || !datePattern.test(query.to)) {
      throw new BadRequestException('To date is required');
    }

    const fromStart = this.toUtcStart(query.from);
    const toStart = this.toUtcStart(query.to);

    if (fromStart.getTime() > toStart.getTime()) {
      throw new BadRequestException('From date must be before to date');
    }

    return {
      from: query.from,
      fromStart,
      to: query.to,
      toExclusive: new Date(toStart.getTime() + 24 * 60 * 60 * 1000),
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
      throw new BadRequestException('Date filter is invalid');
    }

    return date;
  }

  private sumAmount(category: AccountCategory, lines: ProfitLossLine[]) {
    return lines.reduce((total, line) => {
      const movement =
        category === AccountCategory.INCOME
          ? line.credit.minus(line.debit)
          : line.debit.minus(line.credit);

      return total.plus(movement);
    }, new Prisma.Decimal(0));
  }

  private getResultType(net: Prisma.Decimal): ProfitLossResultType {
    if (net.isZero()) {
      return 'BREAK_EVEN';
    }

    return net.greaterThan(0) ? 'PROFIT' : 'LOSS';
  }
}
