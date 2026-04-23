import {
  Controller,
  ForbiddenException,
  Get,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AccountCategory, NormalBalance, Prisma, VoucherStatus } from '@prisma/client';

import { JwtAuthGuard, SupabaseAuthUser } from './auth/jwt-auth.guard';
import { PrismaService } from './prisma.service';

type RequestWithUser = {
  user: SupabaseAuthUser;
};

type DashboardSummaryContext = {
  organizationId: string;
  roleKey: string;
  userId: string;
};

type DashboardLine = {
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
};

type DashboardResultType = 'PROFIT' | 'LOSS' | 'BREAK_EVEN';

@UseGuards(JwtAuthGuard)
@Controller('dashboard')
export class DashboardSummaryController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('summary')
  async getSummary(@Req() request: RequestWithUser) {
    const context = await this.requireDashboardSummaryContext(request.user);
    this.requireAdminCapability(context);

    const basis = this.getBasisDates();
    const [
      balanceAccounts,
      earningsAccounts,
      profitLossAccounts,
      trialBalanceAccounts,
      totalAccounts,
      draftVouchers,
      postedVouchers,
      recentVouchers,
    ] = await Promise.all([
      this.prisma.account.findMany({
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
        select: {
          category: true,
          voucherLines: {
            where: {
              voucher: {
                organizationId: context.organizationId,
                status: VoucherStatus.POSTED,
                voucherDate: { lt: basis.toExclusive },
              },
            },
            select: { debit: true, credit: true },
          },
        },
      }),
      this.prisma.account.findMany({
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
                voucherDate: { lt: basis.toExclusive },
              },
            },
            select: { debit: true, credit: true },
          },
        },
      }),
      this.prisma.account.findMany({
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
                voucherDate: {
                  gte: basis.periodFromStart,
                  lt: basis.toExclusive,
                },
              },
            },
            select: { debit: true, credit: true },
          },
        },
      }),
      this.prisma.account.findMany({
        where: {
          organizationId: context.organizationId,
          isPostable: true,
        },
        select: {
          normalBalance: true,
          voucherLines: {
            where: {
              voucher: {
                organizationId: context.organizationId,
                status: VoucherStatus.POSTED,
                voucherDate: { lt: basis.toExclusive },
              },
            },
            select: { debit: true, credit: true },
          },
        },
      }),
      this.prisma.account.count({
        where: { organizationId: context.organizationId },
      }),
      this.prisma.voucher.count({
        where: {
          organizationId: context.organizationId,
          status: VoucherStatus.DRAFT,
        },
      }),
      this.prisma.voucher.count({
        where: {
          organizationId: context.organizationId,
          status: VoucherStatus.POSTED,
        },
      }),
      this.prisma.voucher.findMany({
        where: { organizationId: context.organizationId },
        orderBy: [{ voucherDate: 'desc' }, { createdAt: 'desc' }],
        take: 5,
        select: {
          id: true,
          voucherNo: true,
          voucherDate: true,
          status: true,
          narration: true,
          lines: {
            select: { debit: true },
          },
        },
      }),
    ]);

    const balanceSheet = this.calculateBalanceSheetTotals(
      balanceAccounts,
      earningsAccounts,
    );
    const profitLoss = this.calculateProfitLoss(profitLossAccounts);
    const trialBalance = this.calculateTrialBalance(trialBalanceAccounts);

    return {
      basis: {
        asOf: basis.asOf,
        periodFrom: basis.periodFrom,
        periodTo: basis.periodTo,
      },
      financial: {
        ...balanceSheet,
        netAmount: profitLoss.netAmount,
        netResultType: profitLoss.netResultType,
      },
      operational: {
        totalAccounts,
        draftVouchers,
        postedVouchers,
      },
      trialBalance,
      recentVouchers: recentVouchers.map((voucher) => ({
        id: voucher.id,
        voucherNo: voucher.voucherNo,
        voucherDate: this.toDateOnly(voucher.voucherDate),
        status: voucher.status,
        totalAmount: voucher.lines
          .reduce((total, line) => total.plus(line.debit), new Prisma.Decimal(0))
          .toFixed(2),
        narration: voucher.narration,
      })),
    };
  }

  private async requireDashboardSummaryContext(
    authUser: SupabaseAuthUser,
  ): Promise<DashboardSummaryContext> {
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

  private requireAdminCapability(context: DashboardSummaryContext) {
    if (!['admin', 'owner'].includes(context.roleKey)) {
      throw new ForbiddenException('Admin access required');
    }
  }

  private getBasisDates() {
    const now = new Date();
    const asOfStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    );
    const periodFromStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    );

    return {
      asOf: this.toDateOnly(asOfStart),
      periodFrom: this.toDateOnly(periodFromStart),
      periodTo: this.toDateOnly(asOfStart),
      periodFromStart,
      toExclusive: new Date(asOfStart.getTime() + 24 * 60 * 60 * 1000),
    };
  }

  private calculateBalanceSheetTotals(
    balanceAccounts: Array<{
      category: AccountCategory;
      voucherLines: DashboardLine[];
    }>,
    earningsAccounts: Array<{
      category: AccountCategory;
      voucherLines: DashboardLine[];
    }>,
  ) {
    let totalAssets = new Prisma.Decimal(0);
    let totalLiabilities = new Prisma.Decimal(0);
    let totalEquity = new Prisma.Decimal(0);

    for (const account of balanceAccounts) {
      const amount = this.sumBalanceAmount(account.category, account.voucherLines);

      if (account.category === AccountCategory.ASSET) {
        totalAssets = totalAssets.plus(amount);
      } else if (account.category === AccountCategory.LIABILITY) {
        totalLiabilities = totalLiabilities.plus(amount);
      } else {
        totalEquity = totalEquity.plus(amount);
      }
    }

    totalEquity = totalEquity.plus(this.sumCurrentEarnings(earningsAccounts));

    return {
      totalAssets: totalAssets.toFixed(2),
      totalLiabilities: totalLiabilities.toFixed(2),
      totalEquity: totalEquity.toFixed(2),
      totalLiabilitiesAndEquity: totalLiabilities.plus(totalEquity).toFixed(2),
    };
  }

  private calculateProfitLoss(
    accounts: Array<{
      category: AccountCategory;
      voucherLines: DashboardLine[];
    }>,
  ) {
    const net = accounts.reduce((total, account) => {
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

    return {
      netAmount: net.abs().toFixed(2),
      netResultType: this.getResultType(net),
    };
  }

  private calculateTrialBalance(
    accounts: Array<{
      normalBalance: NormalBalance;
      voucherLines: DashboardLine[];
    }>,
  ) {
    let totalDebit = new Prisma.Decimal(0);
    let totalCredit = new Prisma.Decimal(0);

    for (const account of accounts) {
      const signedBalance = account.voucherLines.reduce((total, line) => {
        const movement =
          account.normalBalance === NormalBalance.DEBIT
            ? line.debit.minus(line.credit)
            : line.credit.minus(line.debit);

        return total.plus(movement);
      }, new Prisma.Decimal(0));

      if (signedBalance.isZero()) {
        continue;
      }

      const amount = signedBalance.abs();
      const isNormalSide = signedBalance.greaterThan(0);
      const debitSide =
        account.normalBalance === NormalBalance.DEBIT
          ? isNormalSide
          : !isNormalSide;

      if (debitSide) {
        totalDebit = totalDebit.plus(amount);
      } else {
        totalCredit = totalCredit.plus(amount);
      }
    }

    const difference = totalDebit.minus(totalCredit).abs();

    return {
      totalDebit: totalDebit.toFixed(2),
      totalCredit: totalCredit.toFixed(2),
      difference: difference.toFixed(2),
      isBalanced: difference.isZero(),
    };
  }

  private sumBalanceAmount(category: AccountCategory, lines: DashboardLine[]) {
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
      voucherLines: DashboardLine[];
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

  private getResultType(net: Prisma.Decimal): DashboardResultType {
    if (net.isZero()) {
      return 'BREAK_EVEN';
    }

    return net.greaterThan(0) ? 'PROFIT' : 'LOSS';
  }

  private toDateOnly(date: Date) {
    return date.toISOString().slice(0, 10);
  }
}
