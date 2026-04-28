import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getBearerToken, getSupabaseUser } from '@/lib/auth';

async function requireAdminContext(authUser: { id: string; email: string | null }) {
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
  if (!['admin', 'owner'].includes(membership.role.key)) {
    throw new Error('Admin access required');
  }

  return { userId: user.id, organizationId: membership.organizationId };
}

const membershipSelect = {
  id: true,
  status: true,
  organizationId: true,
  branchId: true,
  user: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      status: true,
    },
  },
  branch: {
    select: {
      id: true,
      name: true,
      code: true,
      status: true,
    },
  },
  role: {
    select: {
      id: true,
      key: true,
      name: true,
      rolePermissions: {
        select: {
          permission: { select: { key: true, name: true } },
        },
      },
    },
  },
} as const;

export async function GET(request: NextRequest) {
  try {
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAdminContext(authUser);

    const memberships = await prisma.membership.findMany({
      where: { organizationId: context.organizationId },
      orderBy: { createdAt: 'asc' },
      select: membershipSelect,
    });

    return NextResponse.json(memberships);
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
    const context = await requireAdminContext(authUser);

    const body = await request.json();
    const { email, firstName, lastName, roleId, branchId } = body;

    await assertRole(context.organizationId, roleId);
    if (branchId) {
      await assertBranch(context.organizationId, branchId);
    }

    const user = await prisma.user.upsert({
      where: { email },
      update: {
        firstName: firstName ?? undefined,
        lastName: lastName ?? undefined,
      },
      create: {
        email,
        firstName: firstName ?? 'Invited',
        lastName: lastName ?? 'User',
        status: 'INVITED',
      },
    });

    const membership = await prisma.membership.upsert({
      where: {
        organizationId_userId: {
          organizationId: context.organizationId,
          userId: user.id,
        },
      },
      update: {
        roleId,
        branchId,
        status: 'INVITED',
      },
      create: {
        organizationId: context.organizationId,
        userId: user.id,
        roleId,
        branchId,
        status: 'INVITED',
      },
      select: membershipSelect,
    });

    return NextResponse.json(membership, { status: 201 });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : error.message?.includes('not found') ? 404 : 400 });
  }
}

async function assertRole(organizationId: string, roleId: string) {
  const role = await prisma.role.findFirst({
    where: { id: roleId, organizationId },
  });
  if (!role) {
    throw new Error('Role was not found');
  }
  return role;
}

async function assertBranch(organizationId: string, branchId: string) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, organizationId },
    select: { id: true },
  });
  if (!branch) {
    throw new Error('Branch was not found');
  }
}
