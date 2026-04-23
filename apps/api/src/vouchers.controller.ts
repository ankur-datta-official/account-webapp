import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { AccountStatus, Prisma, VoucherStatus } from '@prisma/client';

import { JwtAuthGuard, SupabaseAuthUser } from './auth/jwt-auth.guard';
import { PrismaService } from './prisma.service';

type RequestWithUser = {
  user: SupabaseAuthUser;
};

type VoucherContext = {
  organizationId: string;
  roleKey: string;
  userId: string;
};

type VoucherLineBody = {
  accountId?: string;
  description?: string | null;
  debit?: string | number | null;
  credit?: string | number | null;
};

type VoucherBody = {
  voucherDate?: string;
  narration?: string | null;
  lines?: VoucherLineBody[];
};

type NormalizedVoucherLine = {
  accountId: string;
  description: string | null;
  debit: Prisma.Decimal;
  credit: Prisma.Decimal;
  lineNo: number;
};

const voucherSelect = {
  id: true,
  organizationId: true,
  voucherNo: true,
  voucherDate: true,
  narration: true,
  status: true,
  postedAt: true,
  createdAt: true,
  updatedAt: true,
  lines: {
    orderBy: { lineNo: 'asc' },
    select: {
      id: true,
      accountId: true,
      description: true,
      debit: true,
      credit: true,
      lineNo: true,
      account: {
        select: {
          id: true,
          code: true,
          name: true,
          status: true,
          isPostable: true,
        },
      },
    },
  },
} as const;

@UseGuards(JwtAuthGuard)
@Controller('vouchers')
export class VouchersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async listVouchers(@Req() request: RequestWithUser) {
    const context = await this.requireVoucherContext(request.user);
    this.requireAdminCapability(context);

    const vouchers = await this.prisma.voucher.findMany({
      where: { organizationId: context.organizationId },
      orderBy: [{ voucherDate: 'desc' }, { createdAt: 'desc' }],
      select: {
        id: true,
        voucherNo: true,
        voucherDate: true,
        narration: true,
        status: true,
        postedAt: true,
        createdAt: true,
        lines: { select: { debit: true, credit: true } },
      },
    });

    return vouchers.map((voucher) => this.toVoucherSummary(voucher));
  }

  @Get(':id')
  async getVoucher(
    @Req() request: RequestWithUser,
    @Param('id') id: string,
  ) {
    const context = await this.requireVoucherContext(request.user);
    this.requireAdminCapability(context);

    const voucher = await this.prisma.voucher.findFirst({
      where: { id, organizationId: context.organizationId },
      select: voucherSelect,
    });

    if (!voucher) {
      throw new NotFoundException('Voucher was not found');
    }

    return this.toVoucherDetail(voucher);
  }

  @Post()
  async createVoucher(
    @Req() request: RequestWithUser,
    @Body() body: VoucherBody,
  ) {
    const context = await this.requireVoucherContext(request.user);
    this.requireAdminCapability(context);

    const data = await this.validateVoucherBody(context.organizationId, body);

    const voucher = await this.createDraftWithGeneratedNumber(context, data);

    return this.toVoucherDetail(voucher);
  }

  @Patch(':id')
  async updateVoucher(
    @Req() request: RequestWithUser,
    @Param('id') id: string,
    @Body() body: VoucherBody,
  ) {
    const context = await this.requireVoucherContext(request.user);
    this.requireAdminCapability(context);

    const existingVoucher = await this.prisma.voucher.findFirst({
      where: { id, organizationId: context.organizationId },
      select: { id: true, status: true },
    });

    if (!existingVoucher) {
      throw new NotFoundException('Voucher was not found');
    }

    if (existingVoucher.status === VoucherStatus.POSTED) {
      throw new BadRequestException('Posted vouchers cannot be edited');
    }

    const data = await this.validateVoucherBody(context.organizationId, body);

    const voucher = await this.prisma.$transaction(async (tx) => {
      await tx.voucherLine.deleteMany({ where: { voucherId: id } });

      return tx.voucher.update({
        where: { id },
        data: {
          voucherDate: data.voucherDate,
          narration: data.narration,
          lines: {
            create: data.lines.map((line) => ({
              accountId: line.accountId,
              description: line.description,
              debit: line.debit,
              credit: line.credit,
              lineNo: line.lineNo,
            })),
          },
        },
        select: voucherSelect,
      });
    });

    return this.toVoucherDetail(voucher);
  }

  @Post(':id/post')
  async postVoucher(
    @Req() request: RequestWithUser,
    @Param('id') id: string,
  ) {
    const context = await this.requireVoucherContext(request.user);
    this.requireAdminCapability(context);

    const existingVoucher = await this.prisma.voucher.findFirst({
      where: { id, organizationId: context.organizationId },
      select: voucherSelect,
    });

    if (!existingVoucher) {
      throw new NotFoundException('Voucher was not found');
    }

    if (existingVoucher.status === VoucherStatus.POSTED) {
      throw new BadRequestException('Voucher is already posted');
    }

    await this.validatePersistedVoucher(
      context.organizationId,
      existingVoucher.lines,
    );

    const voucher = await this.prisma.voucher.update({
      where: { id },
      data: {
        status: VoucherStatus.POSTED,
        postedAt: new Date(),
        postedById: context.userId,
      },
      select: voucherSelect,
    });

    return this.toVoucherDetail(voucher);
  }

  private async requireVoucherContext(
    authUser: SupabaseAuthUser,
  ): Promise<VoucherContext> {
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

  private requireAdminCapability(context: VoucherContext) {
    if (!['admin', 'owner'].includes(context.roleKey)) {
      throw new ForbiddenException('Admin access required');
    }
  }

  private async validateVoucherBody(
    organizationId: string,
    body: VoucherBody,
  ) {
    if (!body.voucherDate) {
      throw new BadRequestException('Voucher date is required');
    }

    const voucherDate = new Date(body.voucherDate);

    if (Number.isNaN(voucherDate.getTime())) {
      throw new BadRequestException('Voucher date is invalid');
    }

    const lines = this.normalizeLines(body.lines);
    await this.validateAccounts(organizationId, lines);
    this.validateBalancedLines(lines);

    return {
      voucherDate,
      narration: body.narration?.trim() || null,
      lines,
    };
  }

  private normalizeLines(lines: VoucherLineBody[] | undefined) {
    if (!lines || lines.length < 2) {
      throw new BadRequestException('Voucher must have at least two lines');
    }

    return lines.map((line, index) => {
      if (!line.accountId) {
        throw new BadRequestException('Each voucher line needs an account');
      }

      return {
        accountId: line.accountId,
        description: line.description?.trim() || null,
        debit: this.toMoneyDecimal(line.debit, 'Debit'),
        credit: this.toMoneyDecimal(line.credit, 'Credit'),
        lineNo: index + 1,
      };
    });
  }

  private toMoneyDecimal(
    value: string | number | null | undefined,
    label: string,
  ) {
    const rawValue =
      value === null || value === undefined || value === '' ? '0' : String(value);

    let decimal: Prisma.Decimal;

    try {
      decimal = new Prisma.Decimal(rawValue);
    } catch {
      throw new BadRequestException(`${label} amount is invalid`);
    }

    if (decimal.isNegative()) {
      throw new BadRequestException(`${label} amount cannot be negative`);
    }

    if (decimal.decimalPlaces() > 2) {
      throw new BadRequestException(`${label} amount can have at most 2 decimals`);
    }

    return decimal;
  }

  private async validateAccounts(
    organizationId: string,
    lines: NormalizedVoucherLine[],
  ) {
    const accountIds = [...new Set(lines.map((line) => line.accountId))];
    const accounts = await this.prisma.account.findMany({
      where: { organizationId, id: { in: accountIds } },
      select: {
        id: true,
        status: true,
        isPostable: true,
        children: { select: { id: true }, take: 1 },
      },
    });

    const accountsById = new Map(accounts.map((account) => [account.id, account]));

    for (const accountId of accountIds) {
      const account = accountsById.get(accountId);

      if (!account) {
        throw new NotFoundException('Voucher account was not found');
      }

      if (
        account.status !== AccountStatus.ACTIVE ||
        !account.isPostable ||
        account.children.length
      ) {
        throw new BadRequestException(
          'Voucher lines require active postable accounts',
        );
      }
    }
  }

  private validateBalancedLines(lines: NormalizedVoucherLine[]) {
    let totalDebit = new Prisma.Decimal(0);
    let totalCredit = new Prisma.Decimal(0);

    for (const line of lines) {
      const hasDebit = line.debit.greaterThan(0);
      const hasCredit = line.credit.greaterThan(0);

      if (hasDebit && hasCredit) {
        throw new BadRequestException(
          'A voucher line cannot have both debit and credit',
        );
      }

      if (!hasDebit && !hasCredit) {
        throw new BadRequestException(
          'Each voucher line needs a debit or credit amount',
        );
      }

      totalDebit = totalDebit.plus(line.debit);
      totalCredit = totalCredit.plus(line.credit);
    }

    if (totalDebit.isZero() || totalCredit.isZero()) {
      throw new BadRequestException('Voucher total must be greater than zero');
    }

    if (!totalDebit.equals(totalCredit)) {
      throw new BadRequestException('Debit and credit totals must match');
    }
  }

  private async validatePersistedVoucher(
    organizationId: string,
    lines: Array<{
      accountId: string;
      description: string | null;
      debit: Prisma.Decimal;
      credit: Prisma.Decimal;
      lineNo: number;
    }>,
  ) {
    const normalizedLines = lines.map((line) => ({
      accountId: line.accountId,
      description: line.description,
      debit: new Prisma.Decimal(line.debit),
      credit: new Prisma.Decimal(line.credit),
      lineNo: line.lineNo,
    }));

    if (normalizedLines.length < 2) {
      throw new BadRequestException('Voucher must have at least two lines');
    }

    await this.validateAccounts(organizationId, normalizedLines);
    this.validateBalancedLines(normalizedLines);
  }

  private async createDraftWithGeneratedNumber(
    context: VoucherContext,
    data: {
      voucherDate: Date;
      narration: string | null;
      lines: NormalizedVoucherLine[];
    },
  ) {
    const nextSequence = await this.getNextVoucherSequence(
      context.organizationId,
    );

    for (let attempt = 0; attempt < 10; attempt += 1) {
      const voucherNo = this.formatVoucherNo(nextSequence + attempt);

      try {
        return await this.createDraftVoucher(context, data, voucherNo);
      } catch (error) {
        if (!this.isUniqueConstraintError(error)) {
          throw error;
        }
      }
    }

    try {
      return await this.createDraftVoucher(
        context,
        data,
        `${this.formatVoucherNo(nextSequence)}-${Date.now().toString(36)}`,
      );
    } catch (error) {
      if (this.isUniqueConstraintError(error)) {
        throw new ConflictException('Voucher number must be unique');
      }

      throw error;
    }
  }

  private async createDraftVoucher(
    context: VoucherContext,
    data: {
      voucherDate: Date;
      narration: string | null;
      lines: NormalizedVoucherLine[];
    },
    voucherNo: string,
  ) {
    return this.prisma.$transaction((tx) =>
      tx.voucher.create({
        data: {
          organizationId: context.organizationId,
          voucherNo,
          voucherDate: data.voucherDate,
          narration: data.narration,
          status: VoucherStatus.DRAFT,
          createdById: context.userId,
          lines: {
            create: data.lines.map((line) => ({
              accountId: line.accountId,
              description: line.description,
              debit: line.debit,
              credit: line.credit,
              lineNo: line.lineNo,
            })),
          },
        },
        select: voucherSelect,
      }),
    );
  }

  private async getNextVoucherSequence(
    organizationId: string,
  ) {
    const vouchers = await this.prisma.voucher.findMany({
      where: { organizationId, voucherNo: { startsWith: 'JV-' } },
      select: { voucherNo: true },
    });

    const maxSequence = vouchers.reduce((max, voucher) => {
      const match = /^JV-(\d{6})$/.exec(voucher.voucherNo);

      if (!match) {
        return max;
      }

      const sequence = Number(match[1]);

      return Number.isFinite(sequence) && sequence > max ? sequence : max;
    }, 0);

    return maxSequence + 1;
  }

  private formatVoucherNo(sequence: number) {
    return `JV-${String(sequence).padStart(6, '0')}`;
  }

  private toVoucherSummary(voucher: {
    id: string;
    voucherNo: string;
    voucherDate: Date;
    narration: string | null;
    status: VoucherStatus;
    postedAt: Date | null;
    createdAt: Date;
    lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>;
  }) {
    const totals = this.calculateTotals(voucher.lines);

    return {
      id: voucher.id,
      voucherNo: voucher.voucherNo,
      voucherDate: voucher.voucherDate,
      narration: voucher.narration,
      status: voucher.status,
      postedAt: voucher.postedAt,
      createdAt: voucher.createdAt,
      totalDebit: totals.debit.toFixed(2),
      totalCredit: totals.credit.toFixed(2),
      totalAmount: totals.debit.toFixed(2),
      lineCount: voucher.lines.length,
    };
  }

  private toVoucherDetail(voucher: {
    id: string;
    organizationId: string;
    voucherNo: string;
    voucherDate: Date;
    narration: string | null;
    status: VoucherStatus;
    postedAt: Date | null;
    createdAt: Date;
    updatedAt: Date;
    lines: Array<{
      id: string;
      accountId: string;
      description: string | null;
      debit: Prisma.Decimal;
      credit: Prisma.Decimal;
      lineNo: number;
      account: {
        id: string;
        code: string;
        name: string;
        status: AccountStatus;
        isPostable: boolean;
      };
    }>;
  }) {
    const totals = this.calculateTotals(voucher.lines);

    return {
      ...voucher,
      totalDebit: totals.debit.toFixed(2),
      totalCredit: totals.credit.toFixed(2),
      totalAmount: totals.debit.toFixed(2),
      lines: voucher.lines.map((line) => ({
        ...line,
        debit: line.debit.toFixed(2),
        credit: line.credit.toFixed(2),
      })),
    };
  }

  private calculateTotals(
    lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>,
  ) {
    return lines.reduce(
      (totals, line) => ({
        debit: totals.debit.plus(line.debit),
        credit: totals.credit.plus(line.credit),
      }),
      {
        debit: new Prisma.Decimal(0),
        credit: new Prisma.Decimal(0),
      },
    );
  }

  private isUniqueConstraintError(error: unknown) {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002'
    );
  }
}
