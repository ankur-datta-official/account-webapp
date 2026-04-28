import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';
import { AccountStatus, Prisma, VoucherStatus } from '@prisma/client';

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

async function requireVoucherContext(authUser: { id: string; email: string | null }) {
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

function requireAdminCapability(context: { roleKey: string }) {
  if (!['admin', 'owner'].includes(context.roleKey)) {
    throw new Error('Admin access required');
  }
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireVoucherContext(authUser);
    requireAdminCapability(context);

    const voucher = await prisma.voucher.findFirst({
      where: { id, organizationId: context.organizationId },
      select: voucherSelect,
    });

    if (!voucher) {
      return NextResponse.json({ error: 'Voucher was not found' }, { status: 404 });
    }

    return NextResponse.json(toVoucherDetail(voucher));
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : 500 });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireVoucherContext(authUser);
    requireAdminCapability(context);

    const existingVoucher = await prisma.voucher.findFirst({
      where: { id, organizationId: context.organizationId },
      select: { id: true, status: true },
    });

    if (!existingVoucher) {
      return NextResponse.json({ error: 'Voucher was not found' }, { status: 404 });
    }

    if (existingVoucher.status === VoucherStatus.POSTED) {
      return NextResponse.json({ error: 'Posted vouchers cannot be edited' }, { status: 400 });
    }

    const body = await request.json();
    const data = await validateVoucherBody(context.organizationId, body);

    const voucher = await prisma.$transaction(async (tx) => {
      await tx.voucherLine.deleteMany({ where: { voucherId: id } });

      return tx.voucher.update({
        where: { id },
        data: {
          voucherDate: data.voucherDate,
          narration: data.narration,
          lines: {
            create: data.lines.map((line: any) => ({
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

    return NextResponse.json(toVoucherDetail(voucher));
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

function normalizeLines(lines: any[] | undefined) {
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
  const rawValue = value === null || value === undefined || value === '' ? '0' : String(value);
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

async function validateAccounts(organizationId: string, lines: any[]) {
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
    if (account.status !== AccountStatus.ACTIVE || !account.isPostable || account.children.length) {
      throw new Error('Voucher lines require active postable accounts');
    }
  }
}

function validateBalancedLines(lines: any[]) {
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

function toVoucherDetail(voucher: any) {
  const totals = calculateTotals(voucher.lines);

  return {
    ...voucher,
    totalDebit: totals.debit.toFixed(2),
    totalCredit: totals.credit.toFixed(2),
    totalAmount: totals.debit.toFixed(2),
    lines: voucher.lines.map((line: any) => ({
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
    { debit: new Prisma.Decimal(0), credit: new Prisma.Decimal(0) },
  );
}
