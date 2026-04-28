'use client';

import { useEffect, useMemo, useState } from 'react';

import { accountsApi, type Account } from '@/utils/api/accounts';
import {
  ledgerApi,
  type BalanceSide,
  type LedgerResponse,
} from '@/utils/api/ledger';

const today = () => new Date().toISOString().slice(0, 10);

const firstDayOfMonth = () => {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');

  return `${year}-${month}-01`;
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

const formatBalance = (amount: string, side: BalanceSide) =>
  side === 'ZERO' ? '0.00' : `${formatAmount(amount)} ${side === 'DEBIT' ? 'Dr' : 'Cr'}`;

const getFriendlyLedgerError = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : '';

  if (message.includes('Account is required')) {
    return 'Choose an account before applying filters.';
  }

  if (message.includes('From date') || message.includes('To date')) {
    return 'Choose a valid date range.';
  }

  if (message.includes('before to date')) {
    return 'From date must be before to date.';
  }

  if (message.includes('Ledger account was not found')) {
    return 'That ledger account is no longer available in this workspace.';
  }

  if (
    message.includes('Admin access required') ||
    message.includes('Forbidden')
  ) {
    return 'You do not have permission to view the ledger.';
  }

  return fallback;
};

const getAccountLabel = (account: Account, parentIds: Set<string>) => {
  const tags = [
    account.status === 'INACTIVE' ? 'Inactive' : null,
    !account.isPostable || parentIds.has(account.id) ? 'Group' : null,
  ].filter(Boolean);

  return `${account.code} - ${account.name}${tags.length ? ` (${tags.join(', ')})` : ''}`;
};

export function LedgerManagement() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState('');
  const [fromDate, setFromDate] = useState(firstDayOfMonth);
  const [toDate, setToDate] = useState(today);
  const [ledger, setLedger] = useState<LedgerResponse | null>(null);
  const [isLoadingAccounts, setIsLoadingAccounts] = useState(true);
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sortedAccounts = useMemo(
    () => [...accounts].sort((left, right) => left.code.localeCompare(right.code)),
    [accounts],
  );
  const parentIds = useMemo(
    () =>
      new Set(
        accounts
          .map((account) => account.parentId)
          .filter((parentId): parentId is string => Boolean(parentId)),
      ),
    [accounts],
  );

  const loadLedger = async (
    nextAccountId = accountId,
    nextFromDate = fromDate,
    nextToDate = toDate,
  ) => {
    if (!nextAccountId) {
      return;
    }

    if (!nextFromDate || !nextToDate) {
      setError('Choose a valid date range.');
      return;
    }

    if (nextFromDate > nextToDate) {
      setError('From date must be before to date.');
      return;
    }

    setIsLoadingLedger(true);
    setError(null);

    try {
      setLedger(
        await ledgerApi.getLedger({
          accountId: nextAccountId,
          from: nextFromDate,
          to: nextToDate,
        }),
      );
    } catch (ledgerError) {
      setError(
        getFriendlyLedgerError(
          ledgerError,
          'Unable to load ledger. Please try again.',
        ),
      );
    } finally {
      setIsLoadingLedger(false);
    }
  };

  const loadAccounts = async () => {
    setIsLoadingAccounts(true);
    setError(null);

    try {
      const accountResponse = await accountsApi.listAccounts();
      const orderedAccounts = [...accountResponse].sort((left, right) =>
        left.code.localeCompare(right.code),
      );
      const defaultAccountId = orderedAccounts[0]?.id ?? '';

      setAccounts(accountResponse);
      setAccountId(defaultAccountId);

      if (defaultAccountId) {
        await loadLedger(defaultAccountId, fromDate, toDate);
      }
    } catch (accountError) {
      setError(
        getFriendlyLedgerError(
          accountError,
          'Unable to load accounts. Please try again.',
        ),
      );
    } finally {
      setIsLoadingAccounts(false);
    }
  };

  useEffect(() => {
    void loadAccounts();
  }, []);

  const hasOpeningBalance =
    ledger?.summary.openingBalanceSide !== 'ZERO' &&
    ledger?.summary.openingBalance !== '0.00';

  return (
    <div className="workspace-stack">
      <section className="page-intro">
        <div>
          <p className="eyebrow">Accounting</p>
          <h2>General Ledger</h2>
        </div>
        <p>Review posted account activity with opening, running, and closing balances.</p>
      </section>

      <section className="workspace-section ledger-workspace">
        <div className="users-header">
          <div>
            <h3>Account activity</h3>
            <p>Filter posted voucher lines by account and date range.</p>
          </div>
        </div>

        <div className="ledger-toolbar">
          <label>
            <span>Account</span>
            <select
              disabled={isLoadingAccounts || !sortedAccounts.length}
              onChange={(event) => setAccountId(event.target.value)}
              value={accountId}
            >
              <option value="">Select account</option>
              {sortedAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {getAccountLabel(account, parentIds)}
                </option>
              ))}
            </select>
          </label>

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
            disabled={
              isLoadingAccounts ||
              isLoadingLedger ||
              !accountId ||
              !fromDate ||
              !toDate
            }
            onClick={() => void loadLedger()}
            type="button"
          >
            {isLoadingLedger ? 'Applying...' : 'Apply'}
          </button>
        </div>

        {error ? (
          <div className="inline-alert" role="alert">
            <p>{error}</p>
            <button
              className="secondary-action"
              disabled={isLoadingAccounts || isLoadingLedger}
              onClick={() =>
                accountId ? void loadLedger() : void loadAccounts()
              }
              type="button"
            >
              Retry
            </button>
          </div>
        ) : null}

        {isLoadingAccounts ? (
          <div className="state-panel">
            <p className="eyebrow">Loading</p>
            <h3>Loading ledger accounts...</h3>
          </div>
        ) : !sortedAccounts.length ? (
          <div className="state-panel">
            <p className="eyebrow">No accounts</p>
            <h3>Create chart accounts first</h3>
            <p>Ledger activity appears after accounts exist and vouchers are posted.</p>
          </div>
        ) : ledger ? (
          <>
            <div className="ledger-summary-grid">
              <article className="summary-card">
                <p className="eyebrow">Opening</p>
                <h3>
                  {formatBalance(
                    ledger.summary.openingBalance,
                    ledger.summary.openingBalanceSide,
                  )}
                </h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Period debit</p>
                <h3>{formatAmount(ledger.summary.periodDebit)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Period credit</p>
                <h3>{formatAmount(ledger.summary.periodCredit)}</h3>
              </article>
              <article className="summary-card">
                <p className="eyebrow">Closing</p>
                <h3>
                  {formatBalance(
                    ledger.summary.closingBalance,
                    ledger.summary.closingBalanceSide,
                  )}
                </h3>
              </article>
            </div>

            <div className="ledger-account-strip">
              <strong>
                {ledger.account.code} - {ledger.account.name}
              </strong>
              <span>
                {formatDate(ledger.filters.from)} to {formatDate(ledger.filters.to)}
              </span>
            </div>

            {ledger.rows.length ? (
              <div className="ledger-table" role="table" aria-label="General ledger">
                <div className="ledger-table-header" role="row">
                  <span role="columnheader">Date</span>
                  <span role="columnheader">Voucher</span>
                  <span role="columnheader">Narration</span>
                  <span role="columnheader">Line</span>
                  <span role="columnheader">Debit</span>
                  <span role="columnheader">Credit</span>
                  <span role="columnheader">Balance</span>
                </div>

                {ledger.rows.map((row, index) => (
                  <article
                    className="ledger-table-row"
                    key={`${row.voucherId}-${index}`}
                    role="row"
                  >
                    <div role="cell" data-label="Date">
                      {formatDate(row.voucherDate)}
                    </div>
                    <div role="cell" data-label="Voucher">
                      <strong>{row.voucherNo}</strong>
                    </div>
                    <div role="cell" data-label="Narration">
                      {row.narration || 'No narration'}
                    </div>
                    <div role="cell" data-label="Line">
                      {row.lineDescription || 'No line description'}
                    </div>
                    <div role="cell" data-label="Debit">
                      {formatAmount(row.debit)}
                    </div>
                    <div role="cell" data-label="Credit">
                      {formatAmount(row.credit)}
                    </div>
                    <div role="cell" data-label="Balance">
                      {formatBalance(row.runningBalance, row.runningBalanceSide)}
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="state-panel">
                <p className="eyebrow">No entries</p>
                <h3>No posted ledger entries for this period</h3>
                <p>
                  {hasOpeningBalance
                    ? 'Opening and closing balances are still shown above.'
                    : 'Post vouchers for this account to see activity here.'}
                </p>
              </div>
            )}
          </>
        ) : (
          <div className="state-panel">
            <p className="eyebrow">Ready</p>
            <h3>Select an account to view ledger activity</h3>
          </div>
        )}
      </section>
    </div>
  );
}
