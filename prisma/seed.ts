import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

const organizationSeed = {
  name: 'Default Organization',
  slug: 'default-organization',
  baseCurrency: 'USD',
  timezone: 'UTC',
};

const permissions = [
  ['organizations:read', 'Read organizations'],
  ['organizations:create', 'Create organizations'],
  ['organizations:update', 'Update organizations'],
  ['roles:read', 'Read roles'],
  ['roles:create', 'Create roles'],
  ['roles:update', 'Update roles'],
  ['roles:permissions:update', 'Update role permissions'],
  ['branches:read', 'Read branches'],
  ['branches:create', 'Create branches'],
  ['branches:update', 'Update branches'],
  ['branches:delete', 'Delete branches'],
  ['users:read', 'Read users'],
  ['users:invite', 'Invite users'],
  ['users:update', 'Update users'],
] as const;

const userPermissions = [
  'organizations:read',
  'roles:read',
  'branches:read',
  'users:read',
];

const seedAdminEmail = process.env.SEED_ADMIN_EMAIL;
const seedAdminSupabaseUserId = process.env.SEED_ADMIN_SUPABASE_USER_ID;

async function upsertPermissions(organizationId: string) {
  return Promise.all(
    permissions.map(([key, name]) =>
      prisma.permission.upsert({
        where: {
          organizationId_key: {
            organizationId,
            key,
          },
        },
        update: { name },
        create: {
          organizationId,
          key,
          name,
        },
      }),
    ),
  );
}

async function replaceRolePermissions(
  roleId: string,
  rolePermissions: Array<{ id: string }>,
) {
  await prisma.rolePermission.deleteMany({
    where: { roleId },
  });

  if (!rolePermissions.length) {
    return;
  }

  await prisma.rolePermission.createMany({
    data: rolePermissions.map((permission) => ({
      roleId,
      permissionId: permission.id,
    })),
    skipDuplicates: true,
  });
}

async function main() {
  const organization = await prisma.organization.upsert({
    where: { slug: organizationSeed.slug },
    update: {
      name: organizationSeed.name,
      baseCurrency: organizationSeed.baseCurrency,
      timezone: organizationSeed.timezone,
    },
    create: organizationSeed,
  });

  const branch = await prisma.branch.upsert({
    where: {
      organizationId_code: {
        organizationId: organization.id,
        code: 'MAIN',
      },
    },
    update: {
      name: 'Main Branch',
      status: 'ACTIVE',
    },
    create: {
      organizationId: organization.id,
      name: 'Main Branch',
      code: 'MAIN',
      status: 'ACTIVE',
    },
  });

  const seededPermissions = await upsertPermissions(organization.id);

  const adminRole = await prisma.role.upsert({
    where: {
      organizationId_key: {
        organizationId: organization.id,
        key: 'admin',
      },
    },
    update: {
      name: 'Admin',
      description: 'Full organization administration',
      isSystem: true,
    },
    create: {
      organizationId: organization.id,
      name: 'Admin',
      key: 'admin',
      description: 'Full organization administration',
      isSystem: true,
    },
  });

  const userRole = await prisma.role.upsert({
    where: {
      organizationId_key: {
        organizationId: organization.id,
        key: 'user',
      },
    },
    update: {
      name: 'User',
      description: 'Standard organization user',
      isSystem: true,
    },
    create: {
      organizationId: organization.id,
      name: 'User',
      key: 'user',
      description: 'Standard organization user',
      isSystem: true,
    },
  });

  await replaceRolePermissions(adminRole.id, seededPermissions);
  await replaceRolePermissions(
    userRole.id,
    seededPermissions.filter((permission) =>
      userPermissions.includes(permission.key),
    ),
  );

  if (seedAdminEmail && seedAdminSupabaseUserId) {
    const adminUser = await prisma.user.upsert({
      where: { email: seedAdminEmail },
      update: {
        supabaseUserId: seedAdminSupabaseUserId,
        status: 'ACTIVE',
      },
      create: {
        supabaseUserId: seedAdminSupabaseUserId,
        email: seedAdminEmail,
        firstName: 'Admin',
        lastName: 'User',
        status: 'ACTIVE',
      },
    });

    await prisma.membership.upsert({
      where: {
        organizationId_userId: {
          organizationId: organization.id,
          userId: adminUser.id,
        },
      },
      update: {
        branchId: branch.id,
        roleId: adminRole.id,
        status: 'ACTIVE',
      },
      create: {
        organizationId: organization.id,
        userId: adminUser.id,
        branchId: branch.id,
        roleId: adminRole.id,
        status: 'ACTIVE',
      },
    });
  }

  console.log(
    'Seeded default organization, branch, roles, permissions, and admin link.',
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
