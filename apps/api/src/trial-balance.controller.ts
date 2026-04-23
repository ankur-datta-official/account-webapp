import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { NormalBalance, Prisma, VoucherStatus } from '@prisma/client';

import { JwtAuthGuard, SupabaseAuthUser } from './auth/jwt-auth.guard';
import { PrismaService } from './prisma.service';

type RequestWithUser = {
  user: SupabaseAuthUser;
};

type TrialBalanceContext = {
  organizationId: string;
  roleKey: string;
  userId: string;
};

type TrialBalanceFilters = {
  asOf?: string;
};

type TrialBalanceLine = {
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

@UseGuards(JwtAuthGuard)
@Controller('trial-balance')
export class TrialBalanceController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async getTrialBalance(
    @Req() request: RequestWithUser,
    @Query() query: TrialBalanceFilters,
  ) {
    const context = await this.requireTrialBalanceContext(request.user);
    this.requireAdminCapability(context);

    const filters = this.validateFilters(query);
    const accounts = await this.prisma.account.findMany({
      where: {
        organizationId: context.organizationId,
        isPostable: true,
      },
      orderBy: [{ code: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        code: true,
        name: true,
        normalBalance: true,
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

    let totalDebit = new Prisma.Decimal(0);
    let totalCredit = new Prisma.Decimal(0);

    const rows = accounts.flatMap((account) => {
      const signedBalance = this.sumMovement(
        account.normalBalance,
        account.voucherLines,
      );

      if (signedBalance.isZero()) {
        return [];
      }

      const balance = this.toDebitCreditBalance(
        signedBalance,
        account.normalBalance,
      );

      totalDebit = totalDebit.plus(balance.debit);
      totalCredit = totalCredit.plus(balance.credit);

      return [
        {
          accountId: account.id,
          accountCode: account.code,
          accountName: account.name,
          normalBalance: account.normalBalance,
          status: account.status,
          debitBalance: balance.debit.toFixed(2),
          creditBalance: balance.credit.toFixed(2),
        },
      ];
    });

    const difference = totalDebit.minus(totalCredit).abs();

    return {
      filters: {
        asOf: filters.asOf,
      },
      summary: {
        totalDebit: totalDebit.toFixed(2),
        totalCredit: totalCredit.toFixed(2),
        difference: difference.toFixed(2),
        isBalanced: difference.isZero(),
      },
      rows,
    };
  }

  private async requireTrialBalanceContext(
    authUser: SupabaseAuthUser,
  ): Promise<TrialBalanceContext> {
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

  private requireAdminCapability(context: TrialBalanceContext) {
    if (!['admin', 'owner'].includes(context.roleKey)) {
      throw new ForbiddenException('Admin access required');
    }
  }

  private validateFilters(query: TrialBalanceFilters) {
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

  private getMovement(normalBalance: NormalBalance, line: TrialBalanceLine) {
    return normalBalance === NormalBalance.DEBIT
      ? line.debit.minus(line.credit)
      : line.credit.minus(line.debit);
  }

  private sumMovement(normalBalance: NormalBalance, lines: TrialBalanceLine[]) {
    return lines.reduce(
      (total, line) => total.plus(this.getMovement(normalBalance, line)),
      new Prisma.Decimal(0),
    );
  }

  private toDebitCreditBalance(
    signedBalance: Prisma.Decimal,
    normalBalance: NormalBalance,
  ) {
    const amount = signedBalance.abs();
    const isNormalSide = signedBalance.greaterThan(0);
    const debitSide =
      normalBalance === NormalBalance.DEBIT ? isNormalSide : !isNormalSide;

    return {
      debit: debitSide ? amount : new Prisma.Decimal(0),
      credit: debitSide ? new Prisma.Decimal(0) : amount,
    };
  }
}
