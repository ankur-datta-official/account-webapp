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
  role ? `${role.name}` : 'No role assigned';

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
  if (resultType === 'PROFIT') return 'Net Profit';
  if (resultType === 'LOSS') return 'Net Loss';
  return 'Break Even';
};

const getFriendlySummaryError = (error: unknown) => {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('Admin access required') || message.includes('Forbidden')) {
    return 'You do not have permission to view financial dashboard summaries.';
  }
  return 'Unable to load dashboard summary. Please try again.';
};

// Getting Started Guide Component
function GettingStartedGuide({ hasAccounts, hasVouchers }: { hasAccounts: boolean; hasVouchers: boolean }) {
  const steps = [
    {
      number: 1,
      title: 'Set up your Chart of Accounts',
      description: hasAccounts 
        ? 'Review your accounts to ensure they match your business needs.'
        : 'Create accounts to categorize your transactions (Assets, Liabilities, Income, Expenses).',
      actionLabel: hasAccounts ? 'Review Accounts' : 'Create Accounts',
      actionHref: '/dashboard/accounts',
      completed: hasAccounts,
    },
    {
      number: 2,
      title: 'Create your first voucher',
      description: 'Record a journal entry with balanced debits and credits to track business activity.',
      actionLabel: 'New Voucher',
      actionHref: '/dashboard/vouchers',
      completed: hasVouchers,
    },
    {
      number: 3,
      title: 'Post your voucher',
      description: 'Posted vouchers update your ledger and appear in financial reports.',
      actionLabel: 'View Vouchers',
      actionHref: '/dashboard/vouchers',
      completed: hasVouchers,
    },
    {
      number: 4,
      title: 'Review your reports',
      description: 'Check the Ledger, Trial Balance, and Profit & Loss to see your financial position.',
      actionLabel: 'View Reports',
      actionHref: '/dashboard/trial-balance',
      completed: false,
    },
  ];

  const completedCount = steps.filter(s => s.completed).length;

  return (
    <section className="getting-started-card">
      <div className="getting-started-header">
        <div>
          <p className="eyebrow">Getting Started</p>
          <h2>Welcome to accounting</h2>
        </div>
        <div className="getting-started-progress">
          <span className="progress-text">{completedCount} of {steps.length} steps</span>
          <div className="progress-bar">
            <div 
              className="progress-fill" 
              style={{ width: `${(completedCount / steps.length) * 100}%` }}
            />
          </div>
        </div>
      </div>
      
      <div className="getting-started-steps">
        {steps.map((step) => (
          <div 
            key={step.number} 
            className={`getting-started-step ${step.completed ? 'completed' : ''}`}
          >
            <div className="step-number">{step.completed ? '✓' : step.number}</div>
            <div className="step-content">
              <h4>{step.title}</h4>
              <p>{step.description}</p>
              <Link href={step.actionHref} className="step-action">
                {step.actionLabel} →
              </Link>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

// Empty State Component
function EmptyVouchersState() {
  return (
    <div className="empty-state-panel">
      <div className="empty-state-icon">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="M9 14l6-6m-5.5.5h.01m4.99 5h.01M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16l3.5-2 3.5 2 3.5-2 3.5 2z" />
        </svg>
      </div>
      <h4>No vouchers yet</h4>
      <p>Create your first voucher to start generating reports and tracking your financial position.</p>
      <Link href="/dashboard/vouchers" className="primary-action">
        Create First Voucher
      </Link>
    </div>
  );
}

// Empty Accounts State Component  
function EmptyAccountsState() {
  return (
    <div className="empty-state-panel compact">
      <p>
        <strong>No accounts configured.</strong>{' '}
        <Link href="/dashboard/accounts">Set up your Chart of Accounts</Link> to begin recording transactions.
      </p>
    </div>
  );
}

// Financial Summary Card Component
function FinancialSummaryCard({ 
  label, 
  value, 
  subtext, 
  highlight = false 
}: { 
  label: string; 
  value: string; 
  subtext: string; 
  highlight?: boolean;
}) {
  return (
    <article className={`summary-card financial ${highlight ? 'highlight' : ''}`}>
      <div className="summary-label">{label}</div>
      <div className="summary-value">{value}</div>
      <div className="summary-subtext">{subtext}</div>
    </article>
  );
}

export default function DashboardPage() {
  const { me } = useAuthContext();
  const activeMembership = me.memberships[0];
  const allowedNavHrefs = new Set(getDashboardNavItems(me).map((item) => item.href));
  const adminQuickActions = getDashboardQuickActions(me);
  const isFinancialUser = me.roles.includes('admin') || me.roles.includes('owner');

  const [summary, setSummary] = useState<DashboardSummaryResponse | null>(null);
  const [isLoadingSummary, setIsLoadingSummary] = useState(isFinancialUser);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  // Categorized quick actions
  const accountingWorkflowActions = [
    {
      description: 'Create a new journal entry with debit and credit lines.',
      href: '/dashboard/vouchers',
      label: 'New Voucher',
      isPrimary: true,
    },
    {
      description: 'Manage your accounts and review the chart structure.',
      href: '/dashboard/accounts',
      label: 'Chart of Accounts',
    },
    {
      description: 'Post draft vouchers to update the ledger.',
      href: '/dashboard/vouchers',
      label: 'Review & Post',
    },
  ].filter(action => allowedNavHrefs.has(action.href));

  const reportActions = [
    {
      description: 'View detailed transaction history by account.',
      href: '/dashboard/ledger',
      label: 'Ledger',
    },
    {
      description: 'Verify debit and credit balance equality.',
      href: '/dashboard/trial-balance',
      label: 'Trial Balance',
    },
    {
      description: 'Review income, expenses, and profitability.',
      href: '/dashboard/profit-loss',
      label: 'Profit & Loss',
    },
    {
      description: 'View assets, liabilities, and equity position.',
      href: '/dashboard/balance-sheet',
      label: 'Balance Sheet',
    },
  ].filter(action => allowedNavHrefs.has(action.href));

  const loadSummary = async () => {
    if (!isFinancialUser) return;
    setIsLoadingSummary(true);
    setSummaryError(null);
    try {
      const result = await dashboardSummaryApi.getSummary();
      setSummary(result);
    } catch (error) {
      setSummaryError(getFriendlySummaryError(error));
    } finally {
      setIsLoadingSummary(false);
    }
  };

  useEffect(() => {
    void loadSummary();
  }, [isFinancialUser]);

  const hasAccounts = summary ? summary.operational.totalAccounts > 0 : false;
  const hasVouchers = summary ? summary.operational.postedVouchers + summary.operational.draftVouchers > 0 : false;

  return (
    <div className="dashboard-page-stack">
      {/* Compact Workspace Context */}
      <div className="dashboard-context-bar">
        <div className="context-item">
          <span className="context-label">Organization</span>
          <span className="context-value">{activeMembership?.organization.name ?? 'Not assigned'}</span>
        </div>
        <div className="context-divider" />
        <div className="context-item">
          <span className="context-label">Branch</span>
          <span className="context-value">{activeMembership?.branch?.name ?? 'Not assigned'}</span>
        </div>
        <div className="context-divider" />
        <div className="context-item">
          <span className="context-label">Role</span>
          <span className="context-value">{formatRole(activeMembership?.role)}</span>
        </div>
      </div>

      {/* Page Header */}
      <section className="page-intro compact">
        <h1>Dashboard</h1>
        <p>Financial position, performance, and accounting activity overview.</p>
      </section>

      {isFinancialUser ? (
        <>
          {summaryError && (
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
          )}

          {isLoadingSummary && !summary ? (
            <div className="state-panel">
              <p className="eyebrow">Loading</p>
              <h3>Loading financial summary...</h3>
            </div>
          ) : summary ? (
            <>
              {/* Key Financial Summary - 4 Cards */}
              <section className="dashboard-financial-grid" aria-label="Financial summary">
                <FinancialSummaryCard
                  label="Total Assets"
                  value={formatAmount(summary.financial.totalAssets)}
                  subtext={`As of ${formatDate(summary.basis.asOf)}`}
                />
                <FinancialSummaryCard
                  label="Total Liabilities"
                  value={formatAmount(summary.financial.totalLiabilities)}
                  subtext={`As of ${formatDate(summary.basis.asOf)}`}
                />
                <FinancialSummaryCard
                  label="Equity"
                  value={formatAmount(summary.financial.totalEquity)}
                  subtext="Includes retained earnings"
                />
                <FinancialSummaryCard
                  label={getNetLabel(summary.financial.netResultType)}
                  value={formatAmount(summary.financial.netAmount)}
                  subtext={`${formatDate(summary.basis.periodFrom)} – ${formatDate(summary.basis.periodTo)}`}
                  highlight={summary.financial.netResultType === 'PROFIT'}
                />
              </section>

              {/* Getting Started Guide for new users */}
              {!hasVouchers && (
                <GettingStartedGuide hasAccounts={hasAccounts} hasVouchers={hasVouchers} />
              )}

              {/* Operational Stats Row */}
              <section className="dashboard-stats-row" aria-label="Operational overview">
                <div className="stat-item">
                  <span className="stat-value">{summary.operational.totalAccounts}</span>
                  <span className="stat-label">Accounts</span>
                </div>
                <div className="stat-divider" />
                <div className="stat-item">
                  <span className="stat-value">{summary.operational.postedVouchers}</span>
                  <span className="stat-label">Posted</span>
                </div>
                <div className="stat-divider" />
                <div className="stat-item">
                  <span className="stat-value">{summary.operational.draftVouchers}</span>
                  <span className="stat-label">Drafts</span>
                </div>
                <div className="stat-divider" />
                <div className="stat-item trial-balance-status">
                  <span className={`status-indicator ${summary.trialBalance.isBalanced ? 'balanced' : 'unbalanced'}`} />
                  <span className="stat-label">
                    {summary.trialBalance.isBalanced ? 'Trial Balance OK' : 'Review Needed'}
                  </span>
                </div>
              </section>

              {/* Recent Activity Section */}
              <section className="dashboard-activity-section">
                <div className="section-header-row">
                  <h2>Recent Activity</h2>
                  {summary.recentVouchers.length > 0 && (
                    <Link href="/dashboard/vouchers" className="section-link">
                      View all vouchers →
                    </Link>
                  )}
                </div>

                {!hasAccounts ? (
                  <EmptyAccountsState />
                ) : !hasVouchers ? (
                  <EmptyVouchersState />
                ) : summary.recentVouchers.length === 0 ? (
                  <div className="empty-state-panel compact">
                    <p>
                      <strong>All vouchers are posted.</strong>{' '}
                      <Link href="/dashboard/vouchers">Create a new voucher</Link> to record more transactions.
                    </p>
                  </div>
                ) : (
                  <div className="dashboard-voucher-list">
                    {summary.recentVouchers.map((voucher) => (
                      <div className="dashboard-voucher-row" key={voucher.id}>
                        <div className="voucher-info">
                          <strong>{voucher.voucherNo}</strong>
                          <span className="voucher-date">{formatDate(voucher.voucherDate)}</span>
                        </div>
                        <span className={`status-pill ${voucher.status.toLowerCase()}`}>
                          {voucher.status}
                        </span>
                        <div className="voucher-amount">
                          <strong>{formatAmount(voucher.totalAmount)}</strong>
                        </div>
                        <div className="voucher-narration">
                          {voucher.narration ? (
                            <span title={voucher.narration}>{voucher.narration}</span>
                          ) : (
                            <span className="muted">No narration</span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {/* Quick Actions - Accounting Workflow */}
              {accountingWorkflowActions.length > 0 && (
                <section className="quick-actions-section">
                  <h3>Accounting Actions</h3>
                  <div className="quick-actions-grid">
                    {accountingWorkflowActions.map((action) => (
                      <Link 
                        className={`quick-action-tile ${action.isPrimary ? 'primary' : ''}`} 
                        href={action.href} 
                        key={action.label}
                      >
                        <div className="tile-icon">
                          {action.isPrimary ? (
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M12 5v14M5 12h14" />
                            </svg>
                          ) : (
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                            </svg>
                          )}
                        </div>
                        <div className="tile-content">
                          <strong>{action.label}</strong>
                          <span>{action.description}</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              )}

              {/* Quick Actions - Reports */}
              {reportActions.length > 0 && (
                <section className="quick-actions-section">
                  <h3>Reports</h3>
                  <div className="quick-actions-grid reports">
                    {reportActions.map((action) => (
                      <Link 
                        className="quick-action-tile report" 
                        href={action.href} 
                        key={action.label}
                      >
                        <div className="tile-content">
                          <strong>{action.label}</strong>
                          <span>{action.description}</span>
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              )}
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

      {/* Admin Quick Actions - Lower priority */}
      {adminQuickActions.length > 0 && (
        <section className="admin-actions-section">
          <h3>Administration</h3>
          <div className="admin-actions-list">
            {adminQuickActions.map((action) => (
              <Link className="admin-action-link" href={action.href} key={action.label}>
                <span className="admin-action-label">{action.label}</span>
                <span className="admin-action-desc">{action.description}</span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

