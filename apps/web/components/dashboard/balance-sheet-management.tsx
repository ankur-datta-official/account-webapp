'use client';

import { useEffect, useState } from 'react';

import {
  balanceSheetApi,
  type BalanceSheetResponse,
  type BalanceSheetRow,
} from '@/utils/api/balance-sheet';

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

const getFriendlyBalanceSheetError = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : '';

  if (message.includes('As-of date')) {
    return 'Choose a valid as-of date.';
  }

  if (
    message.includes('Admin access required') ||
    message.includes('Forbidden')
  ) {
    return 'You do not have permission to view the balance sheet.';
  }

  return fallback;
};

type BalanceSheetSectionProps = {
  emptyMessage: string;
  rows: BalanceSheetRow[];
  title: string;
  total: string;
};

function BalanceSheetSection({
  emptyMessage,
  rows,
  title,
  total,
}: BalanceSheetSectionProps) {
  return (
    <section className="balance-sheet-section">
      <div className="balance-sheet-section-heading">
        <h3>{title}</h3>
        <strong>{formatAmount(total)}</strong>
      </div>

      {rows.length ? (
        <div
          className="balance-sheet-table"
          role="table"
          aria-label={`${title} accounts`}
        >
          <div className="balance-sheet-table-header" role="row">
            <span role="columnheader">Code</span>
            <span role="columnheader">Account</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Amount</span>
          </div>

          {rows.map((row) => (
            <article
              className={`balance-sheet-table-row ${
                row.isSystemRow ? 'system' : ''
              }`}
              key={row.accountId ?? row.accountCode}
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
              <div role="cell" data-label="Amount">
                {formatAmount(row.amount)}
              </div>
            </article>
          ))}

          <article className="balance-sheet-table-row total" role="row">
            <div role="cell" data-label="Code">
              <strong>Total</strong>
            </div>
            <div role="cell" data-label="Account" />
            <div role="cell" data-label="Status" />
            <div role="cell" data-label="Amount">
              <strong>{formatAmount(total)}</strong>
            </div>
          </article>
        </div>
      ) : (
        <div className="state-panel compact">
          <p>{emptyMessage}</p>
        </div>
      )}
    </section>
  );
}

export function BalanceSheetManagement() {
  const [asOfDate, setAsOfDate] = useState(today);
  const [report, setReport] = useState<BalanceSheetResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadBalanceSheet = async (nextAsOfDate = asOfDate) => {
    if (!nextAsOfDate) {
      setError('Choose a valid as-of date.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      setReport(await balanceSheetApi.getBalanceSheet(nextAsOfDate));
    } catch (balanceSheetError) {
      setError(
        getFriendlyBalanceSheetError(
          balanceSheetError,
          'Unable to generate balance sheet. Please try again.',
        ),
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadBalanceSheet(asOfDate);
  }, []);

  const hasRows =
    Boolean(report?.assets.rows.length) ||
    Boolean(report?.liabilities.rows.length) ||
    Boolean(report?.equity.rows.length);

  return (
    <div className="workspace-stack">
      <section className="page-intro">
        <div>
          <p className="eyebrow">Accounting</p>
          <h2>Balance Sheet</h2>
        </div>
        <p>Review assets, liabilities, and equity from posted accounting activity.</p>
      </section>

      <section className="workspace-section balance-sheet-workspace">
        <div className="users-header">
          <div>
            <h3>Financial position</h3>
            <p>Generate a read-only balance sheet as of a selected date.</p>
          </div>
        </div>

        <div className="balance-sheet-toolbar">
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
            onClick={() => void loadBalanceSheet()}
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
              onClick={() => void loadBalanceSheet()}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : null}

        {isLoading && !report ? (
          <div className="state-panel">
            <p className="eyebrow">Loading</p>
            <h3>Generating balance sheet...</h3>
          </div>
        ) : report ? (
          <>
            <div className="balance-sheet-summary-grid">
              <article className="summary-card">
                <p className="eyebrow">Total assets</p>
                <h3>{formatAmount(report.summary.totalAssets)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Liabilities + equity</p>
                <h3>
                  {formatAmount(report.summary.totalLiabilitiesAndEquity)}
                </h3>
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
              <strong>Balance Sheet</strong>
              <span>As of {formatDate(report.filters.asOf)}</span>
            </div>

            {hasRows ? (
              <>
                <BalanceSheetSection
                  emptyMessage="No posted asset balances as of this date."
                  rows={report.assets.rows}
                  title="Assets"
                  total={report.assets.total}
                />

                <BalanceSheetSection
                  emptyMessage="No posted liability balances as of this date."
                  rows={report.liabilities.rows}
                  title="Liabilities"
                  total={report.liabilities.total}
                />

                <BalanceSheetSection
                  emptyMessage="No posted equity balances as of this date."
                  rows={report.equity.rows}
                  title="Equity"
                  total={report.equity.total}
                />

                <div
                  className={`balance-sheet-result ${
                    report.summary.isBalanced ? 'balanced' : 'out-of-balance'
                  }`}
                >
                  <div>
                    <span>Status</span>
                    <strong>
                      {report.summary.isBalanced ? 'Balanced' : 'Out of balance'}
                    </strong>
                  </div>
                  <div>
                    <span>Total Assets</span>
                    <strong>{formatAmount(report.summary.totalAssets)}</strong>
                  </div>
                  <div>
                    <span>Total Liabilities + Equity</span>
                    <strong>
                      {formatAmount(report.summary.totalLiabilitiesAndEquity)}
                    </strong>
                  </div>
                  <div>
                    <span>Difference</span>
                    <strong>{formatAmount(report.summary.difference)}</strong>
                  </div>
                </div>
              </>
            ) : (
              <div className="state-panel">
                <p className="eyebrow">No balances</p>
                <h3>No posted balance sheet activity as of this date</h3>
                <p>Post vouchers with balance sheet accounts to populate this report.</p>
              </div>
            )}
          </>
        ) : (
          <div className="state-panel">
            <p className="eyebrow">Ready</p>
            <h3>Generate a balance sheet to review financial position</h3>
          </div>
        )}
      </section>
    </div>
  );
}
