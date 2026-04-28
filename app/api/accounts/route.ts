import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';
import { AccountCategory, AccountStatus, NormalBalance, Prisma } from '@prisma/client';

const accountCategories = Object.values(AccountCategory);
const normalBalances = Object.values(NormalBalance);
const accountStatuses = Object.values(AccountStatus);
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

export async function GET(request: NextRequest) {
  try {
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAccountContext(authUser);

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

export async function POST(request: NextRequest) {
  try {
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAccountContext(authUser);
    requireAdminCapability(context);

    const body = await request.json();
    const data = await validateAccountBody(context.organizationId, body, { requireAll: true });

    try {
      const result = await prisma.$transaction(async (tx) => {
        if (data.parentId) {
          await tx.account.update({
            where: { id: data.parentId },
            data: { isPostable: false },
          });
        }

        return tx.account.create({
          data: {
            organizationId: context.organizationId,
            code: data.code!,
            name: data.name!,
            category: data.category!,
            parentId: data.parentId,
            normalBalance: data.normalBalance!,
            isPostable: data.isPostable,
            status: data.status,
          },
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
      });

      return NextResponse.json(result, { status: 201 });
    } catch (error: any) {
      if (isUniqueConstraintError(error)) {
        return NextResponse.json({ error: 'Account code must be unique' }, { status: 409 });
      }
      throw error;
    }
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : 400 });
  }
}

async function validateAccountBody(
  organizationId: string,
  body: any,
  options: { accountId?: string; requireAll: boolean },
) {
  const data: any = {};

  if (options.requireAll && !body.code) {
    throw new Error('Account code is required');
  }

  if (body.code !== undefined) {
    data.code = body.code.trim();
    if (!data.code) throw new Error('Account code is required');

    const existing = await prisma.account.findFirst({
      where: {
        organizationId,
        code: data.code,
        ...(options.accountId ? { id: { not: options.accountId } } : {}),
      },
      select: { id: true },
    });

    if (existing) {
      throw new Error('Account code must be unique');
    }
  }

  if (options.requireAll && !body.name) {
    throw new Error('Account name is required');
  }

  if (body.name !== undefined) {
    data.name = body.name.trim();
    if (!data.name) throw new Error('Account name is required');
  }

  if (options.requireAll && !body.category) {
    throw new Error('Account category is required');
  }

  if (body.category !== undefined) {
    if (!accountCategories.includes(body.category)) {
      throw new Error('Invalid account category');
    }
    data.category = body.category;
  }

  if (options.requireAll && !body.normalBalance) {
    throw new Error('Normal balance is required');
  }

  if (body.normalBalance !== undefined) {
    if (!normalBalances.includes(body.normalBalance)) {
      throw new Error('Invalid normal balance');
    }
    data.normalBalance = body.normalBalance;
  }

  if (body.status !== undefined) {
    if (!accountStatuses.includes(body.status)) {
      throw new Error('Invalid account status');
    }
    data.status = body.status;
  } else if (options.requireAll) {
    data.status = AccountStatus.ACTIVE;
  }

  if (body.isPostable !== undefined) {
    data.isPostable = Boolean(body.isPostable);
  } else if (options.requireAll) {
    data.isPostable = true;
  }

  if (body.parentId !== undefined) {
    if (body.parentId === options.accountId) {
      throw new Error('An account cannot be its own parent');
    }

    data.parentId = body.parentId || null;

    if (data.parentId) {
      const parent = await prisma.account.findFirst({
        where: { id: data.parentId, organizationId },
        select: { id: true, category: true, status: true },
      });

      if (!parent) {
        throw new Error('Account was not found');
      }

      if (parent.status === AccountStatus.INACTIVE) {
        throw new Error('Parent account must be active');
      }

      let effectiveCategory: AccountCategory | undefined = data.category;

      if (!effectiveCategory && options.accountId) {
        const current = await prisma.account.findFirst({
          where: { id: options.accountId, organizationId },
          select: { category: true },
        });
        effectiveCategory = current?.category;
      }

      if (!effectiveCategory) {
        throw new Error('Account category is required');
      }

      if (parent.category !== effectiveCategory) {
        throw new Error('Parent account category must match');
      }

      if (options.accountId) {
        await assertNoHierarchyCycle(organizationId, options.accountId, data.parentId);
      }
    }
  }

  if (options.accountId && body.isPostable === true) {
    const childCount = await prisma.account.count({
      where: { organizationId, parentId: options.accountId },
    });

    if (childCount) {
      throw new Error('Accounts with children cannot be postable');
    }
  }

  if (options.accountId && body.status === AccountStatus.INACTIVE) {
    const activeChildCount = await prisma.account.count({
      where: {
        organizationId,
        parentId: options.accountId,
        status: AccountStatus.ACTIVE,
      },
    });

    if (activeChildCount) {
      throw new Error('Deactivate child accounts first');
    }
  }

  return data;
}

async function assertNoHierarchyCycle(organizationId: string, accountId: string, parentId: string) {
  let cursor: string | null = parentId;

  while (cursor) {
    if (cursor === accountId) {
      throw new Error('Account hierarchy cannot contain a cycle');
    }

    const account: { parentId: string | null } | null = await prisma.account.findFirst({
      where: { id: cursor, organizationId },
      select: { parentId: true },
    });

    cursor = account?.parentId ?? null;
  }
}

function isUniqueConstraintError(error: unknown) {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
