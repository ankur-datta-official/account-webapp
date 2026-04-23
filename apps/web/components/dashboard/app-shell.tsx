'use client';

import type { ReactNode } from 'react';

import { AuthProvider } from '@/components/dashboard/auth-context';
import { DashboardSidebar } from '@/components/dashboard/sidebar';
import { DashboardTopbar } from '@/components/dashboard/topbar';
import type { MeResponse } from '@/utils/api/me';

export function DashboardAppShell({
  children,
  me,
}: {
  children: ReactNode;
  me: MeResponse;
}) {
  return (
    <AuthProvider initialMe={me}>
      <main className="dashboard-shell">
        <DashboardSidebar />
        <section className="dashboard-main">
          <DashboardTopbar />
          <div className="dashboard-content">{children}</div>
        </section>
      </main>
    </AuthProvider>
  );
}
