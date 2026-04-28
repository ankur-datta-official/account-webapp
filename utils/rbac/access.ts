import type { MeResponse } from '@/utils/api/me';
import type { AccessRequirements } from '@/utils/decorators/roles.decorator';

export type UserAccess = {
  roles: string[];
  permissions: string[];
};

export const getUserAccess = (me: MeResponse): UserAccess => {
  return {
    roles: me.roles,
    permissions: me.permissions,
  };
};

export const canAccess = (
  userAccess: UserAccess,
  requirements: AccessRequirements,
) => {
  const hasRequiredRole =
    !requirements.roles?.length ||
    requirements.roles.some((role) => userAccess.roles.includes(role));

  const hasRequiredPermissions =
    !requirements.permissions?.length ||
    requirements.permissions.every((permission) =>
      userAccess.permissions.includes(permission),
    );

  return hasRequiredRole && hasRequiredPermissions;
};
