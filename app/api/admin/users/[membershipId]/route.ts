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

async function assertMembership(organizationId: string, membershipId: string) {
  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: { id: true },
  });
  if (!membership) {
    throw new Error('Membership was not found');
  }
}

async function assertRole(organizationId: string, roleId: string) {
  const role = await prisma.role.findFirst({
    where: { id: roleId, organizationId },
    select: { id: true },
  });
  if (!role) {
    throw new Error('Role was not found');
  }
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

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ membershipId: string }> }) {
  try {
    const { membershipId } = await params;
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAdminContext(authUser);
    await assertMembership(context.organizationId, membershipId);

    const body = await request.json();
    const { roleId, branchId, status } = body;

    if (roleId) {
      await assertRole(context.organizationId, roleId);
    }
    if (branchId) {
      await assertBranch(context.organizationId, branchId);
    }

    const membership = await prisma.membership.update({
      where: { id: membershipId },
      data: {
        roleId,
        branchId,
        status,
      },
      select: membershipSelect,
    });

    return NextResponse.json(membership);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : error.message?.includes('not found') ? 404 : 400 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ membershipId: string }> }) {
  try {
    const { membershipId } = await params;
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAdminContext(authUser);
    await assertMembership(context.organizationId, membershipId);

    const membership = await prisma.membership.update({
      where: { id: membershipId },
      data: { status: 'SUSPENDED' },
      select: membershipSelect,
    });

    return NextResponse.json(membership);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : error.message?.includes('not found') ? 404 : 500 });
  }
}
