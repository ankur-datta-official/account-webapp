'use client';

import { useEffect, useState } from 'react';

import {
  profitLossApi,
  type ProfitLossResponse,
  type ProfitLossResultType,
  type ProfitLossRow,
} from '@/utils/api/profit-loss';

const today = () => new Date().toISOString().slice(0, 10);

const firstDayOfMonth = () => {
  const date = new Date();

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
    2,
    '0',
  )}-01`;
};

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

const getResultLabel = (resultType: ProfitLossResultType) => {
  if (resultType === 'PROFIT') {
    return 'Net Profit';
  }

  if (resultType === 'LOSS') {
    return 'Net Loss';
  }

  return 'Break Even';
};

const getFriendlyProfitLossError = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : '';

  if (message.includes('From date') || message.includes('To date')) {
    return 'Choose a valid date range.';
  }

  if (message.includes('Date filter')) {
    return 'Choose valid calendar dates.';
  }

  if (
    message.includes('Admin access required') ||
    message.includes('Forbidden')
  ) {
    return 'You do not have permission to view profit and loss.';
  }

  return fallback;
};

type ProfitLossSectionProps = {
  emptyMessage: string;
  rows: ProfitLossRow[];
  title: string;
  total: string;
};

function ProfitLossSection({
  emptyMessage,
  rows,
  title,
  total,
}: ProfitLossSectionProps) {
  return (
    <section className="profit-loss-section">
      <div className="profit-loss-section-heading">
        <h3>{title}</h3>
        <strong>{formatAmount(total)}</strong>
      </div>

      {rows.length ? (
        <div
          className="profit-loss-table"
          role="table"
          aria-label={`${title} accounts`}
        >
          <div className="profit-loss-table-header" role="row">
            <span role="columnheader">Code</span>
            <span role="columnheader">Account</span>
            <span role="columnheader">Status</span>
            <span role="columnheader">Amount</span>
          </div>

          {rows.map((row) => (
            <article className="profit-loss-table-row" key={row.accountId} role="row">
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

          <article className="profit-loss-table-row total" role="row">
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

export function ProfitLossManagement() {
  const [fromDate, setFromDate] = useState(firstDayOfMonth);
  const [toDate, setToDate] = useState(today);
  const [report, setReport] = useState<ProfitLossResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProfitLoss = async (
    nextFromDate = fromDate,
    nextToDate = toDate,
  ) => {
    if (!nextFromDate || !nextToDate) {
      setError('Choose a valid date range.');
      return;
    }

    if (new Date(nextFromDate) > new Date(nextToDate)) {
      setError('From date must be before to date.');
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      setReport(
        await profitLossApi.getProfitLoss({
          from: nextFromDate,
          to: nextToDate,
        }),
      );
    } catch (profitLossError) {
      setError(
        getFriendlyProfitLossError(
          profitLossError,
          'Unable to generate profit and loss. Please try again.',
        ),
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadProfitLoss(fromDate, toDate);
  }, []);

  const hasRows =
    Boolean(report?.income.rows.length) || Boolean(report?.expense.rows.length);

  return (
    <div className="workspace-stack">
      <section className="page-intro">
        <div>
          <p className="eyebrow">Accounting</p>
          <h2>Profit &amp; Loss</h2>
        </div>
        <p>Review income, expenses, and net result from posted accounting activity.</p>
      </section>

      <section className="workspace-section profit-loss-workspace">
        <div className="users-header">
          <div>
            <h3>Financial performance</h3>
            <p>Generate a read-only profit and loss report for a selected period.</p>
          </div>
        </div>

        <div className="profit-loss-toolbar">
          <label>
            <span>From</span>
            <input
              onChange={(event) => setFromDate(event.target.value)}
              type="date"
              value={fromDate}
            />
          </label>

          <label>
            <span>To</span>
            <input
              onChange={(event) => setToDate(event.target.value)}
              type="date"
              value={toDate}
            />
          </label>

          <button
            disabled={isLoading || !fromDate || !toDate}
            onClick={() => void loadProfitLoss()}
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
              onClick={() => void loadProfitLoss()}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : null}

        {isLoading && !report ? (
          <div className="state-panel">
            <p className="eyebrow">Loading</p>
            <h3>Generating profit and loss...</h3>
          </div>
        ) : report ? (
          <>
            <div className="profit-loss-summary-grid">
              <article className="summary-card">
                <p className="eyebrow">Total income</p>
                <h3>{formatAmount(report.summary.totalIncome)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Total expense</p>
                <h3>{formatAmount(report.summary.totalExpense)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">
                  {getResultLabel(report.summary.resultType)}
                </p>
                <h3>{formatAmount(report.summary.netAmount)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Period</p>
                <h3>
                  {formatDate(report.filters.from)} - {formatDate(report.filters.to)}
                </h3>
              </article>
            </div>

            <div className="ledger-account-strip">
              <strong>Profit &amp; Loss</strong>
              <span>
                {formatDate(report.filters.from)} to {formatDate(report.filters.to)}
              </span>
            </div>

            {hasRows ? (
              <>
                <ProfitLossSection
                  emptyMessage="No posted income activity for this period."
                  rows={report.income.rows}
                  title="Income"
                  total={report.income.total}
                />

                <ProfitLossSection
                  emptyMessage="No posted expense activity for this period."
                  rows={report.expense.rows}
                  title="Expense"
                  total={report.expense.total}
                />

                <div
                  className={`profit-loss-result ${report.summary.resultType.toLowerCase()}`}
                >
                  <span>{getResultLabel(report.summary.resultType)}</span>
                  <strong>{formatAmount(report.summary.netAmount)}</strong>
                </div>
              </>
            ) : (
              <div className="state-panel">
                <p className="eyebrow">No activity</p>
                <h3>No posted income or expense activity for this period</h3>
                <p>Post vouchers with income or expense accounts to populate this report.</p>
              </div>
            )}
          </>
        ) : (
          <div className="state-panel">
            <p className="eyebrow">Ready</p>
            <h3>Generate a profit and loss report to review period performance</h3>
          </div>
        )}
      </section>
    </div>
  );
}
