'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { useAuthContext } from '@/components/dashboard/auth-context';
import { signOut } from '@/utils/supabase/client';

const workspaceContextKey = 'account:me';

const getDisplayName = (me: ReturnType<typeof useAuthContext>['me']) => {
  const fullName = [me.user.firstName, me.user.lastName]
    .filter(Boolean)
    .join(' ')
    .trim();

  return fullName || me.user.email || 'Signed in user';
};

export function DashboardTopbar() {
  const router = useRouter();
  const { me } = useAuthContext();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const activeMembership = me.memberships[0];
  const displayName = useMemo(() => getDisplayName(me), [me]);

  const handleSignOut = async () => {
    setIsSigningOut(true);
    await signOut();
    window.sessionStorage.removeItem(workspaceContextKey);
    router.replace('/login');
    router.refresh();
  };

  return (
    <header className="dashboard-topbar">
      <div>
        <p className="eyebrow">Workspace</p>
        <h1>{activeMembership?.organization.name ?? 'Dashboard'}</h1>
      </div>

      <div className="topbar-account">
        <div>
          <strong>{displayName}</strong>
          <span>{activeMembership?.role.name ?? 'No role assigned'}</span>
        </div>
        <button
          className="secondary-action"
          disabled={isSigningOut}
          onClick={handleSignOut}
          type="button"
        >
          {isSigningOut ? 'Signing out...' : 'Sign out'}
        </button>
      </div>
    </header>
  );
}
