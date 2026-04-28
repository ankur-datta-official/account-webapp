import type { ReactElement } from 'react';
import { redirect } from 'next/navigation';

import { getMe } from '@/utils/api/me';
import { RequirePermissions, RequireRoles } from '@/utils/decorators/roles.decorator';
import type {
  AccessRequirements,
  ProtectedComponent,
} from '@/utils/decorators/roles.decorator';
import { canAccess, getUserAccess } from '@/utils/rbac/access';
import { createClient } from '@/utils/supabase/server';

export { RequirePermissions, RequireRoles };

export const requireAccess = async (requirements: AccessRequirements) => {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    redirect('/login');
  }

  const me = await getMe(session.access_token);

  if (!canAccess(getUserAccess(me), requirements)) {
    redirect('/unauthorized');
  }

  return me;
};

export const withAccess = <P extends object>(
  Page: ProtectedComponent<P>,
): ((props: P) => Promise<ReactElement>) => {
  return async function ProtectedPage(props: P) {
    await requireAccess(Page.accessRequirements ?? {});

    return <Page {...props} />;
  };
};
