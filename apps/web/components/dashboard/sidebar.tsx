'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { useAuthContext } from '@/components/dashboard/auth-context';
import { getDashboardNavItems } from '@/utils/rbac/navigation';

const getInitials = (value: string) =>
  value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');

export function DashboardSidebar() {
  const pathname = usePathname();
  const { me } = useAuthContext();
  const navItems = getDashboardNavItems(me);
  const organization = me.memberships[0]?.organization;

  return (
    <aside className="dashboard-sidebar">
      <div className="brand-lockup">
        <span className="brand-mark" aria-hidden="true">
          EA
        </span>
        <div>
          <p className="eyebrow">Enterprise Accounting</p>
          <strong>{organization?.name ?? 'Workspace'}</strong>
        </div>
      </div>

      <nav className="dashboard-nav" aria-label="Dashboard navigation">
        {navItems.map((item) => {
          const isActive =
            pathname === item.href ||
            (item.href !== '/dashboard' && pathname.startsWith(item.href));

          return (
            <Link
              aria-current={isActive ? 'page' : undefined}
              className={isActive ? 'dashboard-nav-link active' : 'dashboard-nav-link'}
              href={item.href}
              key={item.href}
            >
              <span className="nav-glyph" aria-hidden="true">
                {getInitials(item.label)}
              </span>
              <span>
                <strong>{item.label}</strong>
                <small>{item.description}</small>
              </span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
