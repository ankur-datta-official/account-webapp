import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';
import { AccountCategory, Prisma, VoucherStatus } from '@prisma/client';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
type ProfitLossResultType = 'PROFIT' | 'LOSS' | 'BREAK_EVEN';

async function requireProfitLossContext(authUser: { id: string; email: string | null }) {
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
    const context = await requireProfitLossContext(authUser);
    requireAdminCapability(context);

    const { searchParams } = new URL(request.url);
    const from = searchParams.get('from') || undefined;
    const to = searchParams.get('to') || undefined;
    const filters = validateFilters({ from, to });

    const accounts = await prisma.account.findMany({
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
              voucherDate: { gte: filters.fromStart, lt: filters.toExclusive },
            },
          },
          select: { debit: true, credit: true },
        },
      },
    });

    let totalIncome = new Prisma.Decimal(0);
    let totalExpense = new Prisma.Decimal(0);
    const incomeRows: any[] = [];
    const expenseRows: any[] = [];

    for (const account of accounts) {
      const amount = sumAmount(account.category, account.voucherLines);
      if (amount.isZero()) continue;

      const row = { accountId: account.id, accountCode: account.code, accountName: account.name, status: account.status, amount: amount.toFixed(2) };

      if (account.category === AccountCategory.INCOME) {
        totalIncome = totalIncome.plus(amount);
        incomeRows.push(row);
      } else {
        totalExpense = totalExpense.plus(amount);
        expenseRows.push(row);
      }
    }

    const net = totalIncome.minus(totalExpense);

    return NextResponse.json({
      filters: { from: filters.from, to: filters.to },
      summary: {
        totalIncome: totalIncome.toFixed(2),
        totalExpense: totalExpense.toFixed(2),
        netAmount: net.abs().toFixed(2),
        resultType: getResultType(net),
      },
      income: { total: totalIncome.toFixed(2), rows: incomeRows },
      expense: { total: totalExpense.toFixed(2), rows: expenseRows },
    });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : 400 });
  }
}

function validateFilters(query: { from?: string; to?: string }) {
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

  return { from: query.from, fromStart, to: query.to, toExclusive: new Date(toStart.getTime() + 24 * 60 * 60 * 1000) };
}

function toUtcStart(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (Number.isNaN(date.getTime()) || date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error('Date filter is invalid');
  }
  return date;
}

function sumAmount(category: AccountCategory, lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>) {
  return lines.reduce((total, line) => {
    const movement = category === AccountCategory.INCOME ? line.credit.minus(line.debit) : line.debit.minus(line.credit);
    return total.plus(movement);
  }, new Prisma.Decimal(0));
}

function getResultType(net: Prisma.Decimal): ProfitLossResultType {
  if (net.isZero()) return 'BREAK_EVEN';
  return net.greaterThan(0) ? 'PROFIT' : 'LOSS';
}
