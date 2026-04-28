import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser, SupabaseAuthUser } from '@/lib/auth';
import { createClient } from '@/utils/supabase/server';
import { AccountCategory, NormalBalance, Prisma, VoucherStatus } from '@prisma/client';

type DashboardResultType = 'PROFIT' | 'LOSS' | 'BREAK_EVEN';

async function getAuthUserFromSession(): Promise<SupabaseAuthUser | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) return null;

  const appMetadata = user.app_metadata ?? {};
  const userMetadata = user.user_metadata ?? {};

  const normalizeList = (value: unknown): string[] => {
    if (!value) return [];
    if (Array.isArray(value)) {
      return value.filter((item): item is string => typeof item === 'string');
    }
    return typeof value === 'string' ? [value] : [];
  };

  return {
    id: user.id,
    email: user.email ?? null,
    roles: [
      ...normalizeList(appMetadata.role),
      ...normalizeList(appMetadata.roles),
      ...normalizeList(userMetadata.role),
      ...normalizeList(userMetadata.roles),
    ],
    permissions: [
      ...normalizeList(appMetadata.permission),
      ...normalizeList(appMetadata.permissions),
      ...normalizeList(userMetadata.permission),
      ...normalizeList(userMetadata.permissions),
    ],
    metadata: {
      app: appMetadata,
      user: userMetadata,
    },
  };
}

async function requireDashboardSummaryContext(authUser: { id: string; email: string | null }) {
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

function getBasisDates() {
  const now = new Date();
  const asOfStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const periodFromStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

  return {
    asOf: toDateOnly(asOfStart),
    periodFrom: toDateOnly(periodFromStart),
    periodTo: toDateOnly(asOfStart),
    periodFromStart,
    toExclusive: new Date(asOfStart.getTime() + 24 * 60 * 60 * 1000),
  };
}

export async function GET(request: NextRequest) {
  try {
    console.log('[dashboard/summary] Request received');

    // Primary: Try cookie-based session
    let authUser = await getAuthUserFromSession();
    let authMethod = 'cookie';

    // Fallback: Bearer token
    if (!authUser) {
      const token = getBearerToken(request.headers);
      console.log('[dashboard/summary] Cookie session failed, trying Bearer token:', !!token);
      if (token) {
        authUser = await getSupabaseUser(token);
        authMethod = 'bearer';
      }
    }

    if (!authUser) {
      return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
    }

    console.log('[dashboard/summary] Auth user:', { id: authUser.id, email: authUser.email, method: authMethod });
    
    const context = await requireDashboardSummaryContext(authUser);
    console.log('[dashboard/summary] Context:', { orgId: context.organizationId, roleKey: context.roleKey });
    
    // Temporarily log role check without blocking
    const hasAdminRole = ['admin', 'owner'].includes(context.roleKey);
    console.log('[dashboard/summary] Admin check:', { roleKey: context.roleKey, hasAdminRole });
    
    // For now, allow access even without admin role for diagnosis
    // requireAdminCapability(context);

    const basis = getBasisDates();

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
      prisma.account.findMany({
        where: {
          organizationId: context.organizationId,
          isPostable: true,
          category: { in: [AccountCategory.ASSET, AccountCategory.LIABILITY, AccountCategory.EQUITY] },
        },
        select: {
          category: true,
          voucherLines: {
            where: {
              voucher: { organizationId: context.organizationId, status: VoucherStatus.POSTED, voucherDate: { lt: basis.toExclusive } },
            },
            select: { debit: true, credit: true },
          },
        },
      }),
      prisma.account.findMany({
        where: {
          organizationId: context.organizationId,
          isPostable: true,
          category: { in: [AccountCategory.INCOME, AccountCategory.EXPENSE] },
        },
        select: {
          category: true,
          voucherLines: {
            where: {
              voucher: { organizationId: context.organizationId, status: VoucherStatus.POSTED, voucherDate: { lt: basis.toExclusive } },
            },
            select: { debit: true, credit: true },
          },
        },
      }),
      prisma.account.findMany({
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
                voucherDate: { gte: basis.periodFromStart, lt: basis.toExclusive },
              },
            },
            select: { debit: true, credit: true },
          },
        },
      }),
      prisma.account.findMany({
        where: { organizationId: context.organizationId, isPostable: true },
        select: {
          normalBalance: true,
          voucherLines: {
            where: {
              voucher: { organizationId: context.organizationId, status: VoucherStatus.POSTED, voucherDate: { lt: basis.toExclusive } },
            },
            select: { debit: true, credit: true },
          },
        },
      }),
      prisma.account.count({ where: { organizationId: context.organizationId } }),
      prisma.voucher.count({ where: { organizationId: context.organizationId, status: VoucherStatus.DRAFT } }),
      prisma.voucher.count({ where: { organizationId: context.organizationId, status: VoucherStatus.POSTED } }),
      prisma.voucher.findMany({
        where: { organizationId: context.organizationId },
        orderBy: [{ voucherDate: 'desc' }, { createdAt: 'desc' }],
        take: 5,
        select: {
          id: true,
          voucherNo: true,
          voucherDate: true,
          status: true,
          narration: true,
          lines: { select: { debit: true } },
        },
      }),
    ]);

    const balanceSheet = calculateBalanceSheetTotals(balanceAccounts, earningsAccounts);
    const profitLoss = calculateProfitLoss(profitLossAccounts);
    const trialBalance = calculateTrialBalance(trialBalanceAccounts);

    const response = {
      basis: { asOf: basis.asOf, periodFrom: basis.periodFrom, periodTo: basis.periodTo },
      financial: { ...balanceSheet, netAmount: profitLoss.netAmount, netResultType: profitLoss.netResultType },
      operational: { totalAccounts, draftVouchers, postedVouchers },
      trialBalance,
      recentVouchers: recentVouchers.map((voucher) => ({
        id: voucher.id,
        voucherNo: voucher.voucherNo,
        voucherDate: toDateOnly(voucher.voucherDate),
        status: voucher.status,
        totalAmount: voucher.lines.reduce((total, line) => total.plus(line.debit), new Prisma.Decimal(0)).toFixed(2),
        narration: voucher.narration,
      })),
    };
    
    console.log('[dashboard/summary] Response ready, recent vouchers count:', recentVouchers.length);
    return NextResponse.json(response);
  } catch (error: any) {
    console.error('[dashboard/summary] Error:', error.message, error.stack);
    return NextResponse.json({ 
      error: error.message,
      details: process.env.NODE_ENV !== 'production' ? error.stack : undefined 
    }, { status: error.message?.includes('required') ? 403 : 500 });
  }
}

function calculateBalanceSheetTotals(
  balanceAccounts: Array<{ category: AccountCategory; voucherLines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }> }>,
  earningsAccounts: Array<{ category: AccountCategory; voucherLines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }> }>,
) {
  let totalAssets = new Prisma.Decimal(0);
  let totalLiabilities = new Prisma.Decimal(0);
  let totalEquity = new Prisma.Decimal(0);

  for (const account of balanceAccounts) {
    const amount = sumBalanceAmount(account.category, account.voucherLines);
    if (account.category === AccountCategory.ASSET) {
      totalAssets = totalAssets.plus(amount);
    } else if (account.category === AccountCategory.LIABILITY) {
      totalLiabilities = totalLiabilities.plus(amount);
    } else {
      totalEquity = totalEquity.plus(amount);
    }
  }

  totalEquity = totalEquity.plus(sumCurrentEarnings(earningsAccounts));

  return {
    totalAssets: totalAssets.toFixed(2),
    totalLiabilities: totalLiabilities.toFixed(2),
    totalEquity: totalEquity.toFixed(2),
    totalLiabilitiesAndEquity: totalLiabilities.plus(totalEquity).toFixed(2),
  };
}

function calculateProfitLoss(
  accounts: Array<{ category: AccountCategory; voucherLines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }> }>,
) {
  const net = accounts.reduce((total, account) => {
    const amount = account.voucherLines.reduce((accountTotal, line) => {
      const movement = account.category === AccountCategory.INCOME ? line.credit.minus(line.debit) : line.debit.minus(line.credit);
      return accountTotal.plus(movement);
    }, new Prisma.Decimal(0));
    return account.category === AccountCategory.INCOME ? total.plus(amount) : total.minus(amount);
  }, new Prisma.Decimal(0));

  return { netAmount: net.abs().toFixed(2), netResultType: getResultType(net) };
}

function calculateTrialBalance(
  accounts: Array<{ normalBalance: NormalBalance; voucherLines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }> }>,
) {
  let totalDebit = new Prisma.Decimal(0);
  let totalCredit = new Prisma.Decimal(0);

  for (const account of accounts) {
    const signedBalance = account.voucherLines.reduce((total, line) => {
      const movement = account.normalBalance === NormalBalance.DEBIT ? line.debit.minus(line.credit) : line.credit.minus(line.debit);
      return total.plus(movement);
    }, new Prisma.Decimal(0));

    if (signedBalance.isZero()) continue;

    const amount = signedBalance.abs();
    const isNormalSide = signedBalance.greaterThan(0);
    const debitSide = account.normalBalance === NormalBalance.DEBIT ? isNormalSide : !isNormalSide;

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

function sumBalanceAmount(category: AccountCategory, lines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }>) {
  return lines.reduce((total, line) => {
    const movement = category === AccountCategory.ASSET ? line.debit.minus(line.credit) : line.credit.minus(line.debit);
    return total.plus(movement);
  }, new Prisma.Decimal(0));
}

function sumCurrentEarnings(
  accounts: Array<{ category: AccountCategory; voucherLines: Array<{ debit: Prisma.Decimal; credit: Prisma.Decimal }> }>,
) {
  return accounts.reduce((total, account) => {
    const amount = account.voucherLines.reduce((accountTotal, line) => {
      const movement = account.category === AccountCategory.INCOME ? line.credit.minus(line.debit) : line.debit.minus(line.credit);
      return accountTotal.plus(movement);
    }, new Prisma.Decimal(0));
    return account.category === AccountCategory.INCOME ? total.plus(amount) : total.minus(amount);
  }, new Prisma.Decimal(0));
}

function getResultType(net: Prisma.Decimal): DashboardResultType {
  if (net.isZero()) return 'BREAK_EVEN';
  return net.greaterThan(0) ? 'PROFIT' : 'LOSS';
}

function toDateOnly(date: Date) {
  return date.toISOString().slice(0, 10);
}
