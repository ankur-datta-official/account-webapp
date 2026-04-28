import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';
import { NormalBalance, Prisma, VoucherStatus } from '@prisma/client';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

async function requireTrialBalanceContext(authUser: { id: string; email: string | null }) {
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
        select: { organizationId: true, role: { select: { key: true } } },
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
    const context = await requireTrialBalanceContext(authUser);
    requireAdminCapability(context);

    const { searchParams } = new URL(request.url);
    const asOf = searchParams.get('asOf') || undefined;
    const filters = validateFilters({ asOf });

    const accounts = await prisma.account.findMany({
      where: { organizationId: context.organizationId, isPostable: true },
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
          select: { debit: true, credit: true },
        },
      },
    });

    let totalDebit = new Prisma.Decimal(0);
    let totalCredit = new Prisma.Decimal(0);

    const rows = accounts.flatMap((account) => {
      const signedBalance = sumMovement(account.normalBalance, account.voucherLines);
      if (signedBalance.isZero()) return [];

      const balance = toDebitCreditBalance(signedBalance, account.normalBalance);
      totalDebit = totalDebit.plus(balance.debit);
      totalCredit = totalCredit.plus(balance.credit);

      return [{
        accountId: account.id,
        accountCode: account.code,
        accountName: account.name,
        normalBalance: account.normalBalance,
        status: account.status,
        debitBalance: balance.debit.toFixed(2),
        creditBalance: balance.credit.toFixed(2),
      }];
    });

    const difference = totalDebit.minus(totalCredit).abs();

    return NextResponse.json({
      filters: { asOf: filters.asOf },
      summary: {
        totalDebit: totalDebit.toFixed(2),
        totalCredit: totalCredit.toFixed(2),
        difference: difference.toFixed(2),
        isBalanced: difference.isZero(),
      },
      rows,
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : 400 });
  }
}

function validateFilters(query: { asOf?: string }) {
  if (!query.asOf || !datePattern.test(query.asOf)) {
    throw new Error('As-of date is required');
  }
  const asOfStart = toUtcStart(query.asOf);
  return { asOf: query.asOf, toExclusive: new Date(asOfStart.getTime() + 24 * 60 * 60 * 1000) };
}

function toUtcStart(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error('As-of date is invalid');
  }
  return date;
}

function getMovement(normalBalance: NormalBalance, line: { debit: Prisma.Decimal; credit: Prisma.Decimal }) {
  return normalBalance === NormalBalance.DEBIT ? line.debit.minus(line.credit) : line.credit.minus(line.debit);
}

function sumMovement(normalBalance: NormalBalance, lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>) {
  return lines.reduce((total, line) => total.plus(getMovement(normalBalance, line)), new Prisma.Decimal(0));
}

function toDebitCreditBalance(signedBalance: Prisma.Decimal, normalBalance: NormalBalance) {
  const amount = signedBalance.abs();
  const isNormalSide = signedBalance.greaterThan(0);
  const debitSide = normalBalance === NormalBalance.DEBIT ? isNormalSide : !isNormalSide;
  return { debit: debitSide ? amount : new Prisma.Decimal(0), credit: debitSide ? new Prisma.Decimal(0) : amount };
}
