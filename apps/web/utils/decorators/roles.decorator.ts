import type { ComponentType } from 'react';

export type AccessRequirements = {
  roles?: string[];
  permissions?: string[];
};

export type ProtectedComponent<P = Record<string, never>> = ComponentType<P> & {
  accessRequirements?: AccessRequirements;
};

export const RequireRoles =
  (...roles: string[]) =>
  <P, T extends ProtectedComponent<P>>(component: T): T => {
    component.accessRequirements = {
      ...component.accessRequirements,
      roles,
    };

    return component;
  };

export const RequirePermissions =
  (...permissions: string[]) =>
  <P, T extends ProtectedComponent<P>>(component: T): T => {
    component.accessRequirements = {
      ...component.accessRequirements,
      permissions,
    };

    return component;
  };
