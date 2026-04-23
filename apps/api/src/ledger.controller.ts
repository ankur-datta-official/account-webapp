import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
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

type LedgerContext = {
  organizationId: string;
  roleKey: string;
  userId: string;
};

type LedgerFilters = {
  accountId?: string;
  from?: string;
  to?: string;
};

type LedgerLine = {
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
};

type BalanceSide = NormalBalance | 'ZERO';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

@UseGuards(JwtAuthGuard)
@Controller('ledger')
export class LedgerController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async getLedger(
    @Req() request: RequestWithUser,
    @Query() query: LedgerFilters,
  ) {
    const context = await this.requireLedgerContext(request.user);
    this.requireAdminCapability(context);

    const filters = this.validateFilters(query);
    const account = await this.prisma.account.findFirst({
      where: {
        id: filters.accountId,
        organizationId: context.organizationId,
      },
      select: {
        id: true,
        code: true,
        name: true,
        normalBalance: true,
        status: true,
        isPostable: true,
      },
    });

    if (!account) {
      throw new NotFoundException('Ledger account was not found');
    }

    const openingLines = await this.prisma.voucherLine.findMany({
      where: {
        accountId: account.id,
        voucher: {
          organizationId: context.organizationId,
          status: VoucherStatus.POSTED,
          voucherDate: { lt: filters.fromStart },
        },
      },
      select: { debit: true, credit: true },
    });

    const periodLines = await this.prisma.voucherLine.findMany({
      where: {
        accountId: account.id,
        voucher: {
          organizationId: context.organizationId,
          status: VoucherStatus.POSTED,
          voucherDate: {
            gte: filters.fromStart,
            lt: filters.toExclusive,
          },
        },
      },
      orderBy: [
        { voucher: { voucherDate: 'asc' } },
        { voucher: { voucherNo: 'asc' } },
        { lineNo: 'asc' },
        { id: 'asc' },
      ],
      select: {
        id: true,
        debit: true,
        credit: true,
        description: true,
        voucher: {
          select: {
            id: true,
            voucherNo: true,
            voucherDate: true,
            narration: true,
          },
        },
      },
    });

    let runningBalance = this.sumMovement(
      account.normalBalance,
      openingLines,
    );
    let periodDebit = new Prisma.Decimal(0);
    let periodCredit = new Prisma.Decimal(0);

    const rows = periodLines.map((line) => {
      periodDebit = periodDebit.plus(line.debit);
      periodCredit = periodCredit.plus(line.credit);
      runningBalance = runningBalance.plus(
        this.getMovement(account.normalBalance, line),
      );

      const running = this.toDisplayBalance(
        runningBalance,
        account.normalBalance,
      );

      return {
        voucherId: line.voucher.id,
        voucherNo: line.voucher.voucherNo,
        voucherDate: this.toDateOnly(line.voucher.voucherDate),
        narration: line.voucher.narration,
        lineDescription: line.description,
        debit: line.debit.toFixed(2),
        credit: line.credit.toFixed(2),
        runningBalance: running.amount,
        runningBalanceSide: running.side,
      };
    });

    const opening = this.toDisplayBalance(
      this.sumMovement(account.normalBalance, openingLines),
      account.normalBalance,
    );
    const closing = this.toDisplayBalance(runningBalance, account.normalBalance);

    return {
      account,
      filters: {
        from: filters.from,
        to: filters.to,
      },
      summary: {
        openingBalance: opening.amount,
        openingBalanceSide: opening.side,
        periodDebit: periodDebit.toFixed(2),
        periodCredit: periodCredit.toFixed(2),
        closingBalance: closing.amount,
        closingBalanceSide: closing.side,
      },
      rows,
    };
  }

  private async requireLedgerContext(
    authUser: SupabaseAuthUser,
  ): Promise<LedgerContext> {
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

  private requireAdminCapability(context: LedgerContext) {
    if (!['admin', 'owner'].includes(context.roleKey)) {
      throw new ForbiddenException('Admin access required');
    }
  }

  private validateFilters(query: LedgerFilters) {
    if (!query.accountId) {
      throw new BadRequestException('Account is required');
    }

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
      accountId: query.accountId,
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

  private getMovement(normalBalance: NormalBalance, line: LedgerLine) {
    return normalBalance === NormalBalance.DEBIT
      ? line.debit.minus(line.credit)
      : line.credit.minus(line.debit);
  }

  private sumMovement(normalBalance: NormalBalance, lines: LedgerLine[]) {
    return lines.reduce(
      (total, line) => total.plus(this.getMovement(normalBalance, line)),
      new Prisma.Decimal(0),
    );
  }

  private toDisplayBalance(
    signedBalance: Prisma.Decimal,
    normalBalance: NormalBalance,
  ): { amount: string; side: BalanceSide } {
    if (signedBalance.isZero()) {
      return { amount: '0.00', side: 'ZERO' };
    }

    const side =
      signedBalance.greaterThan(0) ? normalBalance : this.opposite(normalBalance);

    return {
      amount: signedBalance.abs().toFixed(2),
      side,
    };
  }

  private opposite(normalBalance: NormalBalance) {
    return normalBalance === NormalBalance.DEBIT
      ? NormalBalance.CREDIT
      : NormalBalance.DEBIT;
  }

  private toDateOnly(date: Date) {
    return date.toISOString().slice(0, 10);
  }
}
