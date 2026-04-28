import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';
import { AccountCategory, AccountStatus, NormalBalance } from '@prisma/client';

const normalizeAccountName = (value: string) => value.trim().toLowerCase();

const defaultRootGroups: Array<{
  category: AccountCategory;
  codeCandidates: string[];
  name: string;
  normalBalance: NormalBalance;
}> = [
  {
    category: AccountCategory.ASSET,
    codeCandidates: ['1000', '1000R', 'ASSET'],
    name: 'Assets',
    normalBalance: NormalBalance.DEBIT,
  },
  {
    category: AccountCategory.LIABILITY,
    codeCandidates: ['2000', '2000R', 'LIABILITY'],
    name: 'Liabilities',
    normalBalance: NormalBalance.CREDIT,
  },
  {
    category: AccountCategory.EQUITY,
    codeCandidates: ['3000', '3000R', 'EQUITY'],
    name: 'Equity',
    normalBalance: NormalBalance.CREDIT,
  },
  {
    category: AccountCategory.INCOME,
    codeCandidates: ['4000', '4000R', 'INCOME'],
    name: 'Income',
    normalBalance: NormalBalance.CREDIT,
  },
  {
    category: AccountCategory.EXPENSE,
    codeCandidates: ['5000', '5000R', 'EXPENSE'],
    name: 'Expense',
    normalBalance: NormalBalance.DEBIT,
  },
];

async function requireAccountContext(authUser: { id: string; email: string | null }) {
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

export async function POST(request: NextRequest) {
  try {
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAccountContext(authUser);
    requireAdminCapability(context);

    await prisma.$transaction(async (tx) => {
      const existingAccounts = await tx.account.findMany({
        where: { organizationId: context.organizationId },
        select: {
          id: true,
          code: true,
          name: true,
          parentId: true,
        },
      });
      const existingCodes = new Set(existingAccounts.map((account) => account.code));

      for (const group of defaultRootGroups) {
        const existingRoot = existingAccounts.find(
          (account) =>
            !account.parentId &&
            normalizeAccountName(account.name) === normalizeAccountName(group.name),
        );

        if (existingRoot) {
          await tx.account.update({
            where: { id: existingRoot.id },
            data: {
              category: group.category,
              normalBalance: group.normalBalance,
              isPostable: false,
              status: AccountStatus.ACTIVE,
            },
          });
          continue;
        }

        const code = getAvailableDefaultRootCode(group.category, group.codeCandidates, existingCodes);
        existingCodes.add(code);

        await tx.account.create({
          data: {
            organizationId: context.organizationId,
            parentId: null,
            code,
            name: group.name,
            category: group.category,
            normalBalance: group.normalBalance,
            isPostable: false,
            status: AccountStatus.ACTIVE,
          },
        });
      }
    });

    const accounts = await prisma.account.findMany({
      where: { organizationId: context.organizationId },
      orderBy: [{ code: 'asc' }, { name: 'asc' }],
      select: {
        id: true,
        organizationId: true,
        parentId: true,
        code: true,
        name: true,
        category: true,
        normalBalance: true,
        isPostable: true,
        status: true,
        parent: {
          select: {
            id: true,
            code: true,
            name: true,
          },
        },
        createdAt: true,
        updatedAt: true,
      },
    });

    return NextResponse.json(accounts);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : 500 });
  }
}

function getAvailableDefaultRootCode(
  category: AccountCategory,
  codeCandidates: string[],
  existingCodes: Set<string>,
) {
  const candidate = codeCandidates.find((code) => !existingCodes.has(code));

  if (candidate) {
    return candidate;
  }

  let suffix = 1;
  let generatedCode = `${category}_ROOT`;

  while (existingCodes.has(generatedCode)) {
    suffix += 1;
    generatedCode = `${category}_ROOT_${suffix}`;
  }

  return generatedCode;
}
