import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';
import { AccountStatus, Prisma, VoucherStatus } from '@prisma/client';

type VoucherContext = {
  organizationId: string;
  roleKey: string;
  userId: string;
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

async function requireVoucherContext(authUser: { id: string; email: string | null }): Promise<VoucherContext> {
  const user = await prisma.user.findFirst({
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
    throw new Error('Active organization membership required');
  }

  return {
    organizationId: membership.organizationId,
    roleKey: membership.role.key,
    userId: user.id,
  };
}

function requireAdminCapability(context: VoucherContext) {
  if (!['admin', 'owner'].includes(context.roleKey)) {
    throw new Error('Admin access required');
  }
}

export async function GET(request: NextRequest) {
  try {
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireVoucherContext(authUser);
    requireAdminCapability(context);

    const vouchers = await prisma.voucher.findMany({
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

    return NextResponse.json(vouchers.map((voucher) => toVoucherSummary(voucher)));
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireVoucherContext(authUser);
    requireAdminCapability(context);

    const body = await request.json();
    const data = await validateVoucherBody(context.organizationId, body);
    const voucher = await createDraftWithGeneratedNumber(context, data);

    return NextResponse.json(toVoucherDetail(voucher), { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : 400 });
  }
}

async function validateVoucherBody(organizationId: string, body: any) {
  if (!body.voucherDate) {
    throw new Error('Voucher date is required');
  }

  const voucherDate = new Date(body.voucherDate);

  if (Number.isNaN(voucherDate.getTime())) {
    throw new Error('Voucher date is invalid');
  }

  const lines = normalizeLines(body.lines);
  await validateAccounts(organizationId, lines);
  validateBalancedLines(lines);

  return {
    voucherDate,
    narration: body.narration?.trim() || null,
    lines,
  };
}

function normalizeLines(lines: any[] | undefined): NormalizedVoucherLine[] {
  if (!lines || lines.length < 2) {
    throw new Error('Voucher must have at least two lines');
  }

  return lines.map((line: any, index: number) => {
    if (!line.accountId) {
      throw new Error('Each voucher line needs an account');
    }

    return {
      accountId: line.accountId,
      description: line.description?.trim() || null,
      debit: toMoneyDecimal(line.debit, 'Debit'),
      credit: toMoneyDecimal(line.credit, 'Credit'),
      lineNo: index + 1,
    };
  });
}

function toMoneyDecimal(value: string | number | null | undefined, label: string): Prisma.Decimal {
  const rawValue =
    value === null || value === undefined || value === '' ? '0' : String(value);

  let decimal: Prisma.Decimal;

  try {
    decimal = new Prisma.Decimal(rawValue);
  } catch {
    throw new Error(`${label} amount is invalid`);
  }

  if (decimal.isNegative()) {
    throw new Error(`${label} amount cannot be negative`);
  }

  if (decimal.decimalPlaces() > 2) {
    throw new Error(`${label} amount can have at most 2 decimals`);
  }

  return decimal;
}

async function validateAccounts(organizationId: string, lines: NormalizedVoucherLine[]) {
  const accountIds = [...new Set(lines.map((line) => line.accountId))];
  const accounts = await prisma.account.findMany({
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
      throw new Error('Voucher account was not found');
    }

    if (
      account.status !== AccountStatus.ACTIVE ||
      !account.isPostable ||
      account.children.length
    ) {
      throw new Error('Voucher lines require active postable accounts');
    }
  }
}

function validateBalancedLines(lines: NormalizedVoucherLine[]) {
  let totalDebit = new Prisma.Decimal(0);
  let totalCredit = new Prisma.Decimal(0);

  for (const line of lines) {
    const hasDebit = line.debit.greaterThan(0);
    const hasCredit = line.credit.greaterThan(0);

    if (hasDebit && hasCredit) {
      throw new Error('A voucher line cannot have both debit and credit');
    }

    if (!hasDebit && !hasCredit) {
      throw new Error('Each voucher line needs a debit or credit amount');
    }

    totalDebit = totalDebit.plus(line.debit);
    totalCredit = totalCredit.plus(line.credit);
  }

  if (totalDebit.isZero() || totalCredit.isZero()) {
    throw new Error('Voucher total must be greater than zero');
  }

  if (!totalDebit.equals(totalCredit)) {
    throw new Error('Debit and credit totals must match');
  }
}

async function createDraftWithGeneratedNumber(
  context: VoucherContext,
  data: { voucherDate: Date; narration: string | null; lines: NormalizedVoucherLine[] },
) {
  const nextSequence = await getNextVoucherSequence(context.organizationId);

  for (let attempt = 0; attempt < 10; attempt += 1) {
    const voucherNo = formatVoucherNo(nextSequence + attempt);

    try {
      return await createDraftVoucher(context, data, voucherNo);
    } catch (error) {
      if (!isUniqueConstraintError(error)) {
        throw error;
      }
    }
  }

  try {
    return await createDraftVoucher(
      context,
      data,
      `${formatVoucherNo(nextSequence)}-${Date.now().toString(36)}`,
    );
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      throw new Error('Voucher number must be unique');
    }
    throw error;
  }
}

async function createDraftVoucher(
  context: VoucherContext,
  data: { voucherDate: Date; narration: string | null; lines: NormalizedVoucherLine[] },
  voucherNo: string,
) {
  return prisma.$transaction((tx) =>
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

async function getNextVoucherSequence(organizationId: string) {
  const vouchers = await prisma.voucher.findMany({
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

function formatVoucherNo(sequence: number) {
  return `JV-${String(sequence).padStart(6, '0')}`;
}

function toVoucherSummary(voucher: {
  id: string;
  voucherNo: string;
  voucherDate: Date;
  narration: string | null;
  status: VoucherStatus;
  postedAt: Date | null;
  createdAt: Date;
  lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>;
}) {
  const totals = calculateTotals(voucher.lines);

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

function toVoucherDetail(voucher: {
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
  const totals = calculateTotals(voucher.lines);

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

function calculateTotals(lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>) {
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

function isUniqueConstraintError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
