import type { MeResponse } from '@/utils/api/me';
import type { AccessRequirements } from '@/utils/decorators/roles.decorator';
import { canAccess, getUserAccess } from '@/utils/rbac/access';

export type DashboardNavItem = {
  description: string;
  href: string;
  label: string;
  requirements?: AccessRequirements;
};

export type DashboardQuickAction = {
  description: string;
  href: string;
  label: string;
  requirements: AccessRequirements[];
};

export const dashboardNavItems: DashboardNavItem[] = [
  {
    description: 'Workspace overview',
    href: '/dashboard',
    label: 'Dashboard',
  },
  {
    description: 'Chart of accounts',
    href: '/dashboard/accounts',
    label: 'Accounts',
  },
  {
    description: 'Journal entries',
    href: '/dashboard/vouchers',
    label: 'Vouchers',
    requirements: { roles: ['admin', 'owner'] },
  },
  {
    description: 'Account activity',
    href: '/dashboard/ledger',
    label: 'Ledger',
    requirements: { roles: ['admin', 'owner'] },
  },
  {
    description: 'Account balances',
    href: '/dashboard/trial-balance',
    label: 'Trial Balance',
    requirements: { roles: ['admin', 'owner'] },
  },
  {
    description: 'Income and expenses',
    href: '/dashboard/profit-loss',
    label: 'Profit & Loss',
    requirements: { roles: ['admin', 'owner'] },
  },
  {
    description: 'Assets and funding',
    href: '/dashboard/balance-sheet',
    label: 'Balance Sheet',
    requirements: { roles: ['admin', 'owner'] },
  },
  {
    description: 'Manage people and access',
    href: '/dashboard/users',
    label: 'Users',
    requirements: { permissions: ['users:read'] },
  },
  {
    description: 'Configure role templates',
    href: '/dashboard/roles',
    label: 'Roles',
    requirements: { permissions: ['roles:read'] },
  },
  {
    description: 'Maintain operating branches',
    href: '/dashboard/branches',
    label: 'Branches',
    requirements: { permissions: ['branches:read'] },
  },
];

export const dashboardQuickActions: DashboardQuickAction[] = [
  {
    description: 'Prepare a new team member profile.',
    href: '/dashboard/users',
    label: 'Create User',
    requirements: [
      { permissions: ['users:invite'] },
      { permissions: ['users:update'] },
    ],
  },
  {
    description: 'Set up a role for future access control.',
    href: '/dashboard/roles',
    label: 'Create Role',
    requirements: [
      { permissions: ['roles:create'] },
      { permissions: ['roles:update'] },
    ],
  },
  {
    description: 'Add a branch workspace for operations.',
    href: '/dashboard/branches',
    label: 'Add Branch',
    requirements: [
      { permissions: ['branches:create'] },
      { permissions: ['branches:update'] },
    ],
  },
];

export const canAccessAny = (
  me: MeResponse,
  requirements: AccessRequirements[],
) => {
  const userAccess = getUserAccess(me);

  return requirements.some((requirement) => canAccess(userAccess, requirement));
};

export const getDashboardNavItems = (me: MeResponse) => {
  const userAccess = getUserAccess(me);

  return dashboardNavItems.filter(
    (item) => !item.requirements || canAccess(userAccess, item.requirements),
  );
};

export const getDashboardQuickActions = (me: MeResponse) =>
  dashboardQuickActions.filter((action) => canAccessAny(me, action.requirements));
