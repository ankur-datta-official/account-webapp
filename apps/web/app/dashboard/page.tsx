'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { useAuthContext } from '@/components/dashboard/auth-context';
import {
  dashboardSummaryApi,
  type DashboardNetResultType,
  type DashboardSummaryResponse,
} from '@/utils/api/dashboard-summary';
import {
  getDashboardNavItems,
  getDashboardQuickActions,
} from '@/utils/rbac/navigation';

const formatRole = (role?: { key: string; name: string }) =>
  role ? `${role.name} (${role.key})` : 'No role assigned';

const formatDate = (value: string) =>
  new Intl.DateTimeFormat('en', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
    year: 'numeric',
  }).format(new Date(`${value}T00:00:00.000Z`));

const formatAmount = (value: string) =>
  new Intl.NumberFormat('en', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(Number(value));

const getNetLabel = (resultType: DashboardNetResultType) => {
  if (resultType === 'PROFIT') {
    return 'Net Profit';
  }

  if (resultType === 'LOSS') {
    return 'Net Loss';
  }

  return 'Break Even';
};

const getFriendlySummaryError = (error: unknown) => {
  const message = error instanceof Error ? error.message : '';

  if (
    message.includes('Admin access required') ||
    message.includes('Forbidden')
  ) {
    return 'You do not have permission to view financial dashboard summaries.';
  }

  return 'Unable to load dashboard summary. Please try again.';
};

export default function DashboardPage() {
  const { me } = useAuthContext();
  const activeMembership = me.memberships[0];
  const accountingActions = [
    {
      description: 'Create or manage journal entries.',
      href: '/dashboard/vouchers',
      label: 'New Voucher',
    },
    {
      description: 'Review account activity.',
      href: '/dashboard/ledger',
      label: 'Ledger',
    },
    {
      description: 'Check debit and credit balances.',
      href: '/dashboard/trial-balance',
      label: 'Trial Balance',
    },
    {
      description: 'Review income and expenses.',
      href: '/dashboard/profit-loss',
      label: 'Profit & Loss',
    },
    {
      description: 'Review assets and funding.',
      href: '/dashboard/balance-sheet',
      label: 'Balance Sheet',
    },
  ];
  const allowedNavHrefs = new Set(getDashboardNavItems(me).map((item) => item.href));
  const visibleAccountingActions = accountingActions.filter((action) =>
    allowedNavHrefs.has(action.href),
  );
  const adminQuickActions = getDashboardQuickActions(me);
  const isFinancialUser =
    me.roles.includes('admin') || me.roles.includes('owner');
  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [isLoadingSummary, setIsLoadingSummary] = useState(isFinancialUser);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const loadSummary = async () => {
    if (!isFinancialUser) {
      return;
    }

    setIsLoadingSummary(true);
    setSummaryError(null);

    try {
      setSummary(await dashboardSummaryApi.getSummary());
    } catch (error) {
      setSummaryError(getFriendlySummaryError(error));
    } finally {
      setIsLoadingSummary(false);
    }
  };

  useEffect(() => {
    void loadSummary();
  }, [isFinancialUser]);

  return (
    <div className="workspace-stack">
      <section className="page-intro">
        <div>
          <p className="eyebrow">Dashboard</p>
          <h2>Financial workspace</h2>
        </div>
        <p>Financial position, performance, and recent accounting activity.</p>
      </section>

      <section className="dashboard-workspace-strip" aria-label="Workspace context">
        <div>
          <span>Organization</span>
          <strong>{activeMembership?.organization.name ?? 'Not assigned'}</strong>
        </div>
        <div>
          <span>Branch</span>
          <strong>{activeMembership?.branch?.name ?? 'Not assigned'}</strong>
        </div>
        <div>
          <span>Role</span>
          <strong>{formatRole(activeMembership?.role)}</strong>
        </div>
        <div>
          <span>User</span>
          <strong>{me.user.email ?? 'No email on file'}</strong>
        </div>
      </section>

      {isFinancialUser ? (
        <>
          {summaryError ? (
            <div className="inline-alert" role="alert">
              <p>{summaryError}</p>
              <button
                className="secondary-action"
                disabled={isLoadingSummary}
                onClick={() => void loadSummary()}
                type="button"
              >
                Retry
              </button>
            </div>
          ) : null}

          {isLoadingSummary && !summary ? (
            <div className="state-panel">
              <p className="eyebrow">Loading</p>
              <h3>Loading financial summary...</h3>
            </div>
          ) : summary ? (
            <>
              <section className="dashboard-summary-grid" aria-label="Financial summary">
                <article className="summary-card">
                  <p className="eyebrow">Total Assets</p>
                  <h3>{formatAmount(summary.financial.totalAssets)}</h3>
                  <p>As of {formatDate(summary.basis.asOf)}</p>
                </article>
                <article className="summary-card">
                  <p className="eyebrow">Total Liabilities</p>
                  <h3>{formatAmount(summary.financial.totalLiabilities)}</h3>
                  <p>As of {formatDate(summary.basis.asOf)}</p>
                </article>
                <article className="summary-card">
                  <p className="eyebrow">Equity</p>
                  <h3>{formatAmount(summary.financial.totalEquity)}</h3>
                  <p>Includes current earnings</p>
                </article>
                <article className="summary-card">
                  <p className="eyebrow">
                    {getNetLabel(summary.financial.netResultType)}
                  </p>
                  <h3>{formatAmount(summary.financial.netAmount)}</h3>
                  <p>
                    {formatDate(summary.basis.periodFrom)} -{' '}
                    {formatDate(summary.basis.periodTo)}
                  </p>
                </article>
              </section>

              <section className="dashboard-operations-grid" aria-label="Operational overview">
                <article className="summary-card">
                  <p className="eyebrow">Total Accounts</p>
                  <h3>{summary.operational.totalAccounts}</h3>
                  <p>Chart of Accounts records</p>
                </article>
                <article className="summary-card">
                  <p className="eyebrow">Draft Vouchers</p>
                  <h3>{summary.operational.draftVouchers}</h3>
                  <p>Awaiting posting</p>
                </article>
                <article className="summary-card">
                  <p className="eyebrow">Posted Vouchers</p>
                  <h3>{summary.operational.postedVouchers}</h3>
                  <p>Included in reports</p>
                </article>
              </section>

              <section className="dashboard-two-column">
                <article className="workspace-section dashboard-status-panel">
                  <div className="section-heading">
                    <div>
                      <p className="eyebrow">Trial Balance</p>
                      <h2>
                        {summary.trialBalance.isBalanced
                          ? 'Balanced'
                          : 'Out of balance'}
                      </h2>
                    </div>
                    <span
                      className={`status-pill ${
                        summary.trialBalance.isBalanced ? 'active' : 'suspended'
                      }`}
                    >
                      {summary.trialBalance.isBalanced ? 'Balanced' : 'Review'}
                    </span>
                  </div>
                  <div className="dashboard-status-grid">
                    <div>
                      <span>Total Debit</span>
                      <strong>{formatAmount(summary.trialBalance.totalDebit)}</strong>
                    </div>
                    <div>
                      <span>Total Credit</span>
                      <strong>{formatAmount(summary.trialBalance.totalCredit)}</strong>
                    </div>
                    <div>
                      <span>Difference</span>
                      <strong>{formatAmount(summary.trialBalance.difference)}</strong>
                    </div>
                  </div>
                </article>

                <article className="workspace-section dashboard-recent-panel">
                  <div className="section-heading">
                    <div>
                      <p className="eyebrow">Recent Activity</p>
                      <h2>Recent vouchers</h2>
                    </div>
                  </div>

                  {summary.recentVouchers.length ? (
                    <div className="dashboard-voucher-list">
                      {summary.recentVouchers.map((voucher) => (
                        <div className="dashboard-voucher-row" key={voucher.id}>
                          <div>
                            <strong>{voucher.voucherNo}</strong>
                            <span>{formatDate(voucher.voucherDate)}</span>
                          </div>
                          <div>
                            <span
                              className={`status-pill ${voucher.status.toLowerCase()}`}
                            >
                              {voucher.status}
                            </span>
                          </div>
                          <div>
                            <strong>{formatAmount(voucher.totalAmount)}</strong>
                            <span>{voucher.narration ?? 'No narration'}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="state-panel compact">
                      <p>No vouchers yet.</p>
                    </div>
                  )}
                </article>
              </section>
            </>
          ) : null}
        </>
      ) : (
        <section className="workspace-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Workspace</p>
              <h2>Your access</h2>
            </div>
            <p>Financial summaries are available to admin and owner roles.</p>
          </div>
        </section>
      )}

      {visibleAccountingActions.length ? (
        <section className="workspace-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Quick Actions</p>
              <h2>Accounting shortcuts</h2>
            </div>
            <p>Open the workflows and reports used most often.</p>
          </div>

          <div className="dashboard-action-grid">
            {visibleAccountingActions.map((action) => (
              <Link className="quick-action-card" href={action.href} key={action.label}>
                <span className="quick-action-plus" aria-hidden="true">
                  +
                </span>
                <strong>{action.label}</strong>
                <p>{action.description}</p>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      {adminQuickActions.length ? (
        <section className="workspace-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Administration</p>
              <h2>Management shortcuts</h2>
            </div>
            <p>Access control and organization setup tools.</p>
          </div>

          <div className="quick-action-grid">
            {adminQuickActions.map((action) => (
              <Link className="quick-action-card" href={action.href} key={action.label}>
                <span className="quick-action-plus" aria-hidden="true">
                  +
                </span>
                <strong>{action.label}</strong>
                <p>{action.description}</p>
              </Link>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
