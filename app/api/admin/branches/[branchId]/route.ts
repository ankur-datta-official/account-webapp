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

async function assertBranch(organizationId: string, branchId: string) {
  const branch = await prisma.branch.findFirst({
    where: { id: branchId, organizationId },
    select: { id: true },
  });
  if (!branch) {
    throw new Error('Branch was not found');
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ branchId: string }> }) {
  try {
    const { branchId } = await params;
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAdminContext(authUser);
    await assertBranch(context.organizationId, branchId);

    const body = await request.json();
    const { name, code, status } = body;

    const branch = await prisma.branch.update({
      where: { id: branchId },
      data: {
        name,
        code: code?.toUpperCase(),
        status,
      },
    });

    return NextResponse.json(branch);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : error.message?.includes('not found') ? 404 : 400 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ branchId: string }> }) {
  try {
    const { branchId } = await params;
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAdminContext(authUser);
    await assertBranch(context.organizationId, branchId);

    const branch = await prisma.branch.update({
      where: { id: branchId },
      data: { status: 'INACTIVE' },
    });

    return NextResponse.json(branch);
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : error.message?.includes('not found') ? 404 : 500 });
  }
}
