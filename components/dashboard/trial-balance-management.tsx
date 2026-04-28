'use client';

import { useEffect, useState } from 'react';

import {
  trialBalanceApi,
  type TrialBalanceResponse,
} from '@/utils/api/trial-balance';

const today = () => new Date().toISOString().slice(0, 10);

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

const getFriendlyTrialBalanceError = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : '';

  if (message.includes('As-of date')) {
    return 'Choose a valid as-of date.';
  }

  if (
    message.includes('Admin access required') ||
    message.includes('Forbidden')
  ) {
    return 'You do not have permission to view the trial balance.';
  }

  return fallback;
};

export function TrialBalanceManagement() {
  const [asOfDate, setAsOfDate] = useState(today);
  const [report, setReport] = useState<TrialBalanceResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadTrialBalance = async (nextAsOfDate = asOfDate) => {
    if (!nextAsOfDate) {
      setError('Choose a valid as-of date.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      setReport(await trialBalanceApi.getTrialBalance(nextAsOfDate));
    } catch (trialBalanceError) {
      setError(
        getFriendlyTrialBalanceError(
          trialBalanceError,
          'Unable to generate trial balance. Please try again.',
        ),
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadTrialBalance(asOfDate);
  }, []);

  return (
    <div className="workspace-stack">
      <section className="page-intro">
        <div>
          <p className="eyebrow">Accounting</p>
          <h2>Trial Balance</h2>
        </div>
        <p>Review account balances from posted accounting activity.</p>
      </section>

      <section className="workspace-section trial-balance-workspace">
        <div className="users-header">
          <div>
            <h3>Account balances</h3>
            <p>Generate a read-only trial balance as of a selected date.</p>
          </div>
        </div>

        <div className="trial-balance-toolbar">
          <label>
            <span>As of</span>
            <input
              onChange={(event) => setAsOfDate(event.target.value)}
              type="date"
              value={asOfDate}
            />
          </label>

          <button
            disabled={isLoading || !asOfDate}
            onClick={() => void loadTrialBalance()}
            type="button"
          >
            {isLoading ? 'Generating...' : 'Generate'}
          </button>
        </div>

        {error ? (
          <div className="inline-alert" role="alert">
            <p>{error}</p>
            <button
              className="secondary-action"
              disabled={isLoading}
              onClick={() => void loadTrialBalance()}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : null}

        {isLoading && !report ? (
          <div className="state-panel">
            <p className="eyebrow">Loading</p>
            <h3>Generating trial balance...</h3>
          </div>
        ) : report ? (
          <>
            <div className="trial-balance-summary-grid">
              <article className="summary-card">
                <p className="eyebrow">Total debit</p>
                <h3>{formatAmount(report.summary.totalDebit)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Total credit</p>
                <h3>{formatAmount(report.summary.totalCredit)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Difference</p>
                <h3>{formatAmount(report.summary.difference)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Status</p>
                <h3>{report.summary.isBalanced ? 'Balanced' : 'Out of balance'}</h3>
              </article>
            </div>

            <div className="ledger-account-strip">
              <strong>Trial Balance</strong>
              <span>As of {formatDate(report.filters.asOf)}</span>
            </div>

            {report.rows.length ? (
              <div
                className="trial-balance-table"
                role="table"
                aria-label="Trial balance"
              >
                <div className="trial-balance-table-header" role="row">
                  <span role="columnheader">Code</span>
                  <span role="columnheader">Account</span>
                  <span role="columnheader">Status</span>
                  <span role="columnheader">Normal</span>
                  <span role="columnheader">Debit</span>
                  <span role="columnheader">Credit</span>
                </div>

                {report.rows.map((row) => (
                  <article
                    className="trial-balance-table-row"
                    key={row.accountId}
                    role="row"
                  >
                    <div role="cell" data-label="Code">
                      <strong>{row.accountCode}</strong>
                    </div>
                    <div role="cell" data-label="Account">
                      {row.accountName}
                    </div>
                    <div role="cell" data-label="Status">
                      <span className={`status-pill ${row.status.toLowerCase()}`}>
                        {row.status}
                      </span>
                    </div>
                    <div role="cell" data-label="Normal">
                      {row.normalBalance === 'DEBIT' ? 'Debit' : 'Credit'}
                    </div>
                    <div role="cell" data-label="Debit">
                      {formatAmount(row.debitBalance)}
                    </div>
                    <div role="cell" data-label="Credit">
                      {formatAmount(row.creditBalance)}
                    </div>
                  </article>
                ))}

                <article className="trial-balance-table-row total" role="row">
                  <div role="cell" data-label="Code">
                    <strong>Total</strong>
                  </div>
                  <div role="cell" data-label="Account" />
                  <div role="cell" data-label="Status" />
                  <div role="cell" data-label="Normal" />
                  <div role="cell" data-label="Debit">
                    <strong>{formatAmount(report.summary.totalDebit)}</strong>
                  </div>
                  <div role="cell" data-label="Credit">
                    <strong>{formatAmount(report.summary.totalCredit)}</strong>
                  </div>
                </article>
              </div>
            ) : (
              <div className="state-panel">
                <p className="eyebrow">No balances</p>
                <h3>No posted account balances as of this date</h3>
                <p>Post vouchers to see accounts appear in the trial balance.</p>
              </div>
            )}
          </>
        ) : (
          <div className="state-panel">
            <p className="eyebrow">Ready</p>
            <h3>Generate a trial balance to review posted balances</h3>
          </div>
        )}
      </section>
    </div>
  );
}
