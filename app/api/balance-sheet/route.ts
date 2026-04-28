import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';
import { AccountCategory, AccountStatus, Prisma, VoucherStatus } from '@prisma/client';

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

async function requireBalanceSheetContext(authUser: { id: string; email: string | null }) {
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
    const context = await requireBalanceSheetContext(authUser);
    requireAdminCapability(context);

    const { searchParams } = new URL(request.url);
    const asOf = searchParams.get('asOf') || undefined;
    const filters = validateFilters({ asOf });

    const balanceAccounts = await prisma.account.findMany({
      where: {
        organizationId: context.organizationId,
        isPostable: true,
        category: { in: [AccountCategory.ASSET, AccountCategory.LIABILITY, AccountCategory.EQUITY] },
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
              voucherDate: { lt: filters.toExclusive },
            },
          },
          select: { debit: true, credit: true },
        },
      },
    });

    const earningsAccounts = await prisma.account.findMany({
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
              voucherDate: { lt: filters.toExclusive },
            },
          },
          select: { debit: true, credit: true },
        },
      },
    });

    let totalAssets = new Prisma.Decimal(0);
    let totalLiabilities = new Prisma.Decimal(0);
    let totalEquity = new Prisma.Decimal(0);

    const assetRows: any[] = [];
    const liabilityRows: any[] = [];
    const equityRows: any[] = [];

    for (const account of balanceAccounts) {
      const amount = sumBalanceAmount(account.category, account.voucherLines);
      if (amount.isZero()) continue;

      const row = { accountId: account.id, accountCode: account.code, accountName: account.name, status: account.status, amount: amount.toFixed(2) };

      if (account.category === AccountCategory.ASSET) {
        totalAssets = totalAssets.plus(amount);
        assetRows.push(row);
      } else if (account.category === AccountCategory.LIABILITY) {
        totalLiabilities = totalLiabilities.plus(amount);
        liabilityRows.push(row);
      } else {
        totalEquity = totalEquity.plus(amount);
        equityRows.push(row);
      }
    }

    const currentEarnings = sumCurrentEarnings(earningsAccounts);
    if (!currentEarnings.isZero()) {
      totalEquity = totalEquity.plus(currentEarnings);
      equityRows.push({
        accountId: null,
        accountCode: 'SYSTEM-CURRENT-EARNINGS',
        accountName: 'Current Earnings',
        status: 'SYSTEM',
        amount: currentEarnings.toFixed(2),
        isSystemRow: true,
      });
    }

    const totalLiabilitiesAndEquity = totalLiabilities.plus(totalEquity);
    const difference = totalAssets.minus(totalLiabilitiesAndEquity).abs();

    return NextResponse.json({
      filters: { asOf: filters.asOf },
      summary: {
        totalAssets: totalAssets.toFixed(2),
        totalLiabilities: totalLiabilities.toFixed(2),
        totalEquity: totalEquity.toFixed(2),
        totalLiabilitiesAndEquity: totalLiabilitiesAndEquity.toFixed(2),
        difference: difference.toFixed(2),
        isBalanced: difference.isZero(),
      },
      assets: { total: totalAssets.toFixed(2), rows: assetRows },
      liabilities: { total: totalLiabilities.toFixed(2), rows: liabilityRows },
      equity: { total: totalEquity.toFixed(2), rows: equityRows },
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

function sumBalanceAmount(category: AccountCategory, lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>) {
  return lines.reduce((total, line) => {
    const movement = category === AccountCategory.ASSET ? line.debit.minus(line.credit) : line.credit.minus(line.debit);
    return total.plus(movement);
  }, new Prisma.Decimal(0));
}

function sumCurrentEarnings(accounts: Array<{ category: AccountCategory; voucherLines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }> }>) {
  return accounts.reduce((total, account) => {
    const amount = account.voucherLines.reduce((accountTotal, line) => {
      const movement = account.category === AccountCategory.INCOME ? line.credit.minus(line.debit) : line.debit.minus(line.credit);
      return accountTotal.plus(movement);
    }, new Prisma.Decimal(0));
    return account.category === AccountCategory.INCOME ? total.plus(amount) : total.minus(amount);
  }, new Prisma.Decimal(0));
}
