import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';
import { NormalBalance, Prisma, VoucherStatus } from '@prisma/client';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
type BalanceSide = NormalBalance | 'ZERO';

async function requireLedgerContext(authUser: { id: string; email: string | null }) {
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

  return { organizationId: membership.organizationId, roleKey: membership.role.key, userId: user.id };
}

function requireAdminCapability(context: { roleKey: string }) {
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
    const context = await requireLedgerContext(authUser);
    requireAdminCapability(context);

    const { searchParams } = new URL(request.url);
    const accountId = searchParams.get('accountId') || undefined;
    const from = searchParams.get('from') || undefined;
    const to = searchParams.get('to') || undefined;

    const filters = validateFilters({ accountId, from, to });

    const account = await prisma.account.findFirst({
      where: { id: filters.accountId, organizationId: context.organizationId },
      select: { id: true, code: true, name: true, normalBalance: true, status: true, isPostable: true },
    });

    if (!account) {
      return NextResponse.json({ error: 'Ledger account was not found' }, { status: 404 });
    }

    const openingLines = await prisma.voucherLine.findMany({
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

    const periodLines = await prisma.voucherLine.findMany({
      where: {
        accountId: account.id,
        voucher: {
          organizationId: context.organizationId,
          status: VoucherStatus.POSTED,
          voucherDate: { gte: filters.fromStart, lt: filters.toExclusive },
        },
      },
      orderBy: [{ voucher: { voucherDate: 'asc' } }, { voucher: { voucherNo: 'asc' } }, { lineNo: 'asc' }, { id: 'asc' }],
      select: {
        id: true,
        debit: true,
        credit: true,
        description: true,
        voucher: { select: { id: true, voucherNo: true, voucherDate: true, narration: true } },
      },
    });

    let runningBalance = sumMovement(account.normalBalance, openingLines);
    let periodDebit = new Prisma.Decimal(0);
    let periodCredit = new Prisma.Decimal(0);

    const rows = periodLines.map((line) => {
      periodDebit = periodDebit.plus(line.debit);
      periodCredit = periodCredit.plus(line.credit);
      runningBalance = runningBalance.plus(getMovement(account.normalBalance, line));
      const running = toDisplayBalance(runningBalance, account.normalBalance);

      return {
        voucherId: line.voucher.id,
        voucherNo: line.voucher.voucherNo,
        voucherDate: toDateOnly(line.voucher.voucherDate),
        narration: line.voucher.narration,
        lineDescription: line.description,
        debit: line.debit.toFixed(2),
        credit: line.credit.toFixed(2),
        runningBalance: running.amount,
        runningBalanceSide: running.side,
      };
    });

    const opening = toDisplayBalance(sumMovement(account.normalBalance, openingLines), account.normalBalance);
    const closing = toDisplayBalance(runningBalance, account.normalBalance);

    return NextResponse.json({
      account,
      filters: { from: filters.from, to: filters.to },
      summary: {
        openingBalance: opening.amount,
        openingBalanceSide: opening.side,
        periodDebit: periodDebit.toFixed(2),
        periodCredit: periodCredit.toFixed(2),
        closingBalance: closing.amount,
        closingBalanceSide: closing.side,
      },
      rows,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : error.message?.includes('not found') ? 404 : 400 });
  }
}

function validateFilters(query: { accountId?: string; from?: string; to?: string }) {
  if (!query.accountId) {
    throw new Error('Account is required');
  }
  if (!query.from || !datePattern.test(query.from)) {
    throw new Error('From date is required');
  }
  if (!query.to || !datePattern.test(query.to)) {
    throw new Error('To date is required');
  }

  const fromStart = toUtcStart(query.from);
  const toStart = toUtcStart(query.to);

  if (fromStart.getTime() > toStart.getTime()) {
    throw new Error('From date must be before to date');
  }

  return {
    accountId: query.accountId,
    from: query.from,
    fromStart,
    to: query.to,
    toExclusive: new Date(toStart.getTime() + 24 * 60 * 60 * 1000),
  };
}

function toUtcStart(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error('Date filter is invalid');
  }
  return date;
}

function getMovement(normalBalance: NormalBalance, line: { debit: Prisma.Decimal; credit: Prisma.Decimal }) {
  return normalBalance === NormalBalance.DEBIT ? line.debit.minus(line.credit) : line.credit.minus(line.debit);
}

function sumMovement(normalBalance: NormalBalance, lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>) {
  return lines.reduce((total, line) => total.plus(getMovement(normalBalance, line)), new Prisma.Decimal(0));
}

function toDisplayBalance(signedBalance: Prisma.Decimal, normalBalance: NormalBalance): { amount: string; side: BalanceSide } {
  if (signedBalance.isZero()) {
    return { amount: '0.00', side: 'ZERO' };
  }
  const side = signedBalance.greaterThan(0) ? normalBalance : opposite(normalBalance);
  return { amount: signedBalance.abs().toFixed(2), side };
}

function opposite(normalBalance: NormalBalance) {
  return normalBalance === NormalBalance.DEBIT ? NormalBalance.CREDIT : NormalBalance.DEBIT;
}

function toDateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}
