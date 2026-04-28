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
        select: { organizationId: true, role: { select: { key: true } } },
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

const roleSelect = {
  id: true,
  name: true,
  key: true,
  description: true,
  isSystem: true,
  rolePermissions: {
    select: { permission: { select: { id: true, key: true, name: true } } },
  },
} as const;

async function assertRole(organizationId: string, roleId: string) {
  const role = await prisma.role.findFirst({ where: { id: roleId, organizationId } });
  if (!role) {
    throw new Error('Role was not found');
  }
  return role;
}

async function replaceRolePermissions(organizationId: string, roleId: string, permissionKeys: string[]) {
  const permissions = await Promise.all(
    permissionKeys.map((key) =>
      prisma.permission.upsert({
        where: { organizationId_key: { organizationId, key } },
        create: { organizationId, key, name: key },
        update: {},
        select: { id: true },
      }),
    ),
  );

  await prisma.rolePermission.deleteMany({ where: { roleId } });

  if (permissions.length) {
    await prisma.rolePermission.createMany({
      data: permissions.map((permission) => ({ roleId, permissionId: permission.id })),
    });
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ roleId: string }> }) {
  try {
    const { roleId } = await params;
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAdminContext(authUser);
    await assertRole(context.organizationId, roleId);

    const body = await request.json();
    const { name, key, description, permissions } = body;

    await prisma.role.update({
      where: { id: roleId },
      data: { name, key, description },
    });

    if (permissions) {
      await replaceRolePermissions(context.organizationId, roleId, permissions);
    }

    return NextResponse.json(await prisma.role.findUnique({ where: { id: roleId }, select: roleSelect }));
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : error.message?.includes('not found') ? 404 : 400 });
  }
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ roleId: string }> }) {
  try {
    const { roleId } = await params;
    const token = getBearerToken(request.headers);
    if (!token) {
      return NextResponse.json({ error: 'Bearer token is required' }, { status: 401 });
    }

    const authUser = await getSupabaseUser(token);
    const context = await requireAdminContext(authUser);
    const role = await assertRole(context.organizationId, roleId);

    if (role.isSystem) {
      return NextResponse.json({ error: 'System roles cannot be deleted' }, { status: 403 });
    }

    await prisma.role.delete({ where: { id: roleId } });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: error.message?.includes('required') ? 403 : error.message?.includes('not found') ? 404 : 400 });
  }
}
