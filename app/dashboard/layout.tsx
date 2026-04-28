import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';

import { DashboardAppShell } from '@/components/dashboard/app-shell';
import { getMe } from '@/utils/api/me';
import { createClient } from '@/utils/supabase/server';

export default async function DashboardLayout({
  children,
}: {
  children: ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.access_token) {
    redirect('/login');
  }

  try {
    const me = await getMe(session.access_token);

    return <DashboardAppShell me={me}>{children}</DashboardAppShell>;
  } catch {
    redirect('/login');
  }
}
