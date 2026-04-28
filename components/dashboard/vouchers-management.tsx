'use client';

import type { FormEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';

import { useAuthContext } from '@/components/dashboard/auth-context';
import { accountsApi, type Account } from '@/utils/api/accounts';
import {
  vouchersApi,
  type VoucherDetail,
  type VoucherInput,
  type VoucherStatus,
  type VoucherSummary,
} from '@/utils/api/vouchers';
import { canAccess, getUserAccess } from '@/utils/rbac/access';

type StatusFilter = 'ALL' | VoucherStatus;
type ModalState =
  | { type: 'create'; draft: VoucherDraft }
  | { type: 'edit'; voucher: VoucherDetail; draft: VoucherDraft }
  | { type: 'view'; voucher: VoucherDetail; draft: VoucherDraft }
  | null;

type VoucherLineDraft = {
  key: string;
  accountId: string;
  description: string;
  debit: string;
  credit: string;
};

type VoucherDraft = {
  voucherDate: string;
  narration: string;
  lines: VoucherLineDraft[];
};

type SelectableAccount = {
  code: string;
  id: string;
  name: string;
};

const statusOptions: StatusFilter[] = ['ALL', 'DRAFT', 'POSTED'];

const today = () => new Date().toISOString().slice(0, 10);

const newLine = (): VoucherLineDraft => ({
  key: crypto.randomUUID(),
  accountId: '',
  description: '',
  debit: '',
  credit: '',
});

const newDraft = (): VoucherDraft => ({
  voucherDate: today(),
  narration: '',
  lines: [newLine(), newLine()],
});

const includesQuery = (value: string | null | undefined, query: string) =>
  value?.toLowerCase().includes(query.toLowerCase()) ?? false;

const parseMoneyCents = (value: string) => {
  const normalized = value.trim();

  if (!normalized) {
    return 0;
  }

  if (!/^\d+(\.\d{0,2})?$/.test(normalized)) {
    return Number.NaN;
  }

  const [dollars, cents = ''] = normalized.split('.');

  return Number(dollars) * 100 + Number(cents.padEnd(2, '0'));
};

const centsToMoney = (value: number) =>
  `${Math.trunc(value / 100)}.${String(Math.abs(value % 100)).padStart(2, '0')}`;

const formatDate = (value: string) =>
  new Intl.DateTimeFormat('en', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
    year: 'numeric',
  }).format(new Date(value));

const formatAmount = (value: string) =>
  new Intl.NumberFormat('en', {
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(Number(value));

const friendlyVoucherError = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : '';

  if (message.includes('at least two lines')) {
    return 'Voucher must have at least two lines.';
  }

  if (message.includes('Debit and credit totals must match')) {
    return 'Debit and credit totals must match.';
  }

  if (message.includes('active postable accounts')) {
    return 'Voucher lines require active postable accounts.';
  }

  if (message.includes('Posted vouchers cannot be edited')) {
    return 'Posted vouchers cannot be edited.';
  }

  if (message.includes('both debit and credit')) {
    return 'A line cannot have both debit and credit.';
  }

  if (message.includes('debit or credit amount')) {
    return 'Each line needs either a debit or a credit amount.';
  }

  if (
    message.includes('Admin access required') ||
    message.includes('Forbidden')
  ) {
    return 'You do not have permission to manage vouchers.';
  }

  return fallback;
};

const detailToSummary = (voucher: VoucherDetail): VoucherSummary => ({
  id: voucher.id,
  voucherNo: voucher.voucherNo,
  voucherDate: voucher.voucherDate,
  narration: voucher.narration,
  status: voucher.status,
  postedAt: voucher.postedAt,
  createdAt: voucher.createdAt,
  totalDebit: voucher.totalDebit,
  totalCredit: voucher.totalCredit,
  totalAmount: voucher.totalAmount,
  lineCount: voucher.lines.length,
});

const detailToDraft = (voucher: VoucherDetail): VoucherDraft => ({
  voucherDate: voucher.voucherDate.slice(0, 10),
  narration: voucher.narration ?? '',
  lines: voucher.lines.map((line) => ({
    key: line.id,
    accountId: line.accountId,
    description: line.description ?? '',
    debit: line.debit === '0.00' ? '' : line.debit,
    credit: line.credit === '0.00' ? '' : line.credit,
  })),
});

export function VouchersManagement() {
  const { me } = useAuthContext();
  const userAccess = getUserAccess(me);
  const canManageVouchers = canAccess(userAccess, {
    roles: ['admin', 'owner'],
  });

  const [vouchers, setVouchers] = useState<VoucherSummary[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [modal, setModal] = useState<ModalState>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectableAccounts = useMemo(() => {
    const parentIds = new Set(
      accounts
        .map((account) => account.parentId)
        .filter((parentId): parentId is string => Boolean(parentId)),
    );

    return accounts
      .filter(
        (account) =>
          account.status === 'ACTIVE' &&
          account.isPostable &&
          !parentIds.has(account.id),
      )
      .sort((left, right) => left.code.localeCompare(right.code));
  }, [accounts]);

  const filteredVouchers = useMemo(
    () =>
      vouchers.filter((voucher) => {
        const matchesStatus =
          statusFilter === 'ALL' || voucher.status === statusFilter;
        const matchesQuery =
          !query ||
          includesQuery(voucher.voucherNo, query) ||
          includesQuery(voucher.narration, query) ||
          includesQuery(voucher.status, query);

        return matchesStatus && matchesQuery;
      }),
    [query, statusFilter, vouchers],
  );

  const loadWorkspaceData = async () => {
    setIsLoading(true);
    setError(null);

    try {
      const [voucherResponse, accountResponse] = await Promise.all([
        vouchersApi.listVouchers(),
        accountsApi.listAccounts(),
      ]);

      setVouchers(voucherResponse);
      setAccounts(accountResponse);
    } catch (loadError) {
      setError(
        friendlyVoucherError(
          loadError,
          'Unable to load vouchers. Please try again.',
        ),
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspaceData();
  }, []);

  const upsertVoucher = (voucher: VoucherSummary) => {
    setVouchers((currentVouchers) => {
      const exists = currentVouchers.some((item) => item.id === voucher.id);

      if (!exists) {
        return [voucher, ...currentVouchers];
      }

      return currentVouchers.map((item) =>
        item.id === voucher.id ? voucher : item,
      );
    });
  };

  const openVoucher = async (
    voucher: VoucherSummary,
    type: 'edit' | 'view',
  ) => {
    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const detail = await vouchersApi.getVoucher(voucher.id);
      setModal({
        type,
        voucher: detail,
        draft: detailToDraft(detail),
      });
    } catch (detailError) {
      setError(
        friendlyVoucherError(
          detailError,
          'Unable to open voucher. Please try again.',
        ),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const updateDraft = (draft: VoucherDraft) => {
    setModal((currentModal) =>
      currentModal ? { ...currentModal, draft } : currentModal,
    );
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!modal || modal.type === 'view') {
      return;
    }

    const validationMessage = validateDraft(modal.draft);

    if (validationMessage) {
      setError(validationMessage);
      return;
    }

    const body = draftToInput(modal.draft);

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const savedVoucher =
        modal.type === 'create'
          ? await vouchersApi.createVoucher(body)
          : await vouchersApi.updateVoucher(modal.voucher.id, body);

      upsertVoucher(detailToSummary(savedVoucher));
      setMessage(
        modal.type === 'create' ? 'Voucher created.' : 'Voucher updated.',
      );
      setModal(null);
    } catch (saveError) {
      setError(
        friendlyVoucherError(
          saveError,
          modal.type === 'create'
            ? 'Unable to create voucher. Please check the lines and try again.'
            : 'Unable to update voucher. Please try again.',
        ),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const postVoucher = async (voucher: VoucherSummary) => {
    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const postedVoucher = await vouchersApi.postVoucher(voucher.id);
      upsertVoucher(detailToSummary(postedVoucher));
      setMessage(`${postedVoucher.voucherNo} posted.`);
    } catch (postError) {
      setError(
        friendlyVoucherError(
          postError,
          'Unable to post voucher. Please check the voucher and try again.',
        ),
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="workspace-stack">
      <section className="page-intro">
        <div>
          <p className="eyebrow">Accounting</p>
          <h2>Vouchers</h2>
        </div>
        <p>Create balanced journal entries that will support ledgers and reports.</p>
      </section>

      <section className="workspace-section vouchers-workspace">
        <div className="users-header">
          <div>
            <h3>Journal vouchers</h3>
            <p>Maintain draft and posted accounting entries for this workspace.</p>
          </div>
          <button
            disabled={!canManageVouchers || isLoading}
            onClick={() => setModal({ type: 'create', draft: newDraft() })}
            type="button"
          >
            New Voucher
          </button>
        </div>

        <div className="vouchers-toolbar">
          <label>
            <span>Search</span>
            <input
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search voucher no, narration, or status"
              type="search"
              value={query}
            />
          </label>

          <label>
            <span>Status</span>
            <select
              onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
              value={statusFilter}
            >
              {statusOptions.map((status) => (
                <option key={status} value={status}>
                  {status === 'ALL' ? 'All statuses' : status}
                </option>
              ))}
            </select>
          </label>
        </div>

        {message ? <p className="success-message">{message}</p> : null}
        {error ? (
          <div className="inline-alert" role="alert">
            <p>{error}</p>
            <button
              className="secondary-action"
              disabled={isLoading}
              onClick={() => void loadWorkspaceData()}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : null}
        {!isLoading && !selectableAccounts.length ? (
          <div className="inline-alert" role="status">
            <p>
              Create at least two active postable accounts in Chart of Accounts
              before recording vouchers.
            </p>
          </div>
        ) : null}

        {isLoading ? (
          <div className="state-panel">
            <p className="eyebrow">Loading</p>
            <h3>Loading vouchers...</h3>
          </div>
        ) : filteredVouchers.length ? (
          <div className="vouchers-table" role="table" aria-label="Vouchers">
            <div className="vouchers-table-header" role="row">
              <span role="columnheader">Voucher no</span>
              <span role="columnheader">Date</span>
              <span role="columnheader">Status</span>
              <span role="columnheader">Total</span>
              <span role="columnheader">Narration</span>
              <span role="columnheader">Actions</span>
            </div>

            {filteredVouchers.map((voucher) => (
              <article className="vouchers-table-row" role="row" key={voucher.id}>
                <div role="cell" data-label="Voucher no">
                  <strong>{voucher.voucherNo}</strong>
                </div>
                <div role="cell" data-label="Date">
                  {formatDate(voucher.voucherDate)}
                </div>
                <div role="cell" data-label="Status">
                  <span className={`status-pill ${voucher.status.toLowerCase()}`}>
                    {voucher.status}
                  </span>
                </div>
                <div role="cell" data-label="Total">
                  {formatAmount(voucher.totalAmount)}
                </div>
                <div role="cell" data-label="Narration">
                  {voucher.narration || 'No narration'}
                </div>
                <div className="voucher-actions" role="cell" data-label="Actions">
                  <button
                    className="secondary-action"
                    disabled={isSaving}
                    onClick={() =>
                      void openVoucher(
                        voucher,
                        voucher.status === 'DRAFT' ? 'edit' : 'view',
                      )
                    }
                    type="button"
                  >
                    {voucher.status === 'DRAFT' ? 'Edit' : 'View'}
                  </button>
                  <button
                    className="secondary-action"
                    disabled={
                      !canManageVouchers ||
                      isSaving ||
                      voucher.status === 'POSTED'
                    }
                    onClick={() => void postVoucher(voucher)}
                    type="button"
                  >
                    Post
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="state-panel">
            <p className="eyebrow">No vouchers</p>
            <h3>No matching vouchers found</h3>
            <p>Create a balanced voucher when you are ready to record entries.</p>
          </div>
        )}
      </section>

      {modal ? (
        <VoucherModal
          canManageVouchers={canManageVouchers}
          draft={modal.draft}
          isSaving={isSaving}
          mode={modal.type}
          onClose={() => setModal(null)}
          onDraftChange={updateDraft}
          onSubmit={handleSubmit}
          selectableAccounts={selectableAccounts}
          voucher={modal.type === 'create' ? undefined : modal.voucher}
        />
      ) : null}
    </div>
  );
}

function validateDraft(draft: VoucherDraft) {
  if (!draft.voucherDate) {
    return 'Voucher date is required.';
  }

  if (draft.lines.length < 2) {
    return 'Voucher must have at least two lines.';
  }

  const totals = calculateDraftTotals(draft);

  if (totals.hasInvalidAmount) {
    return 'Amounts must be positive values with at most two decimals.';
  }

  if (draft.lines.some((line) => !line.accountId)) {
    return 'Choose an account for every voucher line.';
  }

  if (draft.lines.some((line) => line.debit.trim() && line.credit.trim())) {
    return 'A line cannot have both debit and credit.';
  }

  if (
    draft.lines.some((line) => !line.debit.trim() && !line.credit.trim())
  ) {
    return 'Each line needs either a debit or a credit amount.';
  }

  if (totals.debit === 0 || totals.credit === 0) {
    return 'Voucher total must be greater than zero.';
  }

  if (totals.debit !== totals.credit) {
    return 'Debit and credit totals must match.';
  }

  return null;
}

function draftToInput(draft: VoucherDraft): VoucherInput {
  return {
    voucherDate: draft.voucherDate,
    narration: draft.narration.trim() || null,
    lines: draft.lines.map((line) => ({
      accountId: line.accountId,
      description: line.description.trim() || null,
      debit: centsToMoney(parseMoneyCents(line.debit)),
      credit: centsToMoney(parseMoneyCents(line.credit)),
    })),
  };
}

function calculateDraftTotals(draft: VoucherDraft) {
  return draft.lines.reduce(
    (totals, line) => {
      const debit = parseMoneyCents(line.debit);
      const credit = parseMoneyCents(line.credit);

      return {
        debit: Number.isNaN(debit) ? totals.debit : totals.debit + debit,
        credit: Number.isNaN(credit) ? totals.credit : totals.credit + credit,
        hasInvalidAmount:
          totals.hasInvalidAmount ||
          Number.isNaN(debit) ||
          Number.isNaN(credit),
      };
    },
    { debit: 0, credit: 0, hasInvalidAmount: false },
  );
}

function VoucherModal({
  canManageVouchers,
  draft,
  isSaving,
  mode,
  onClose,
  onDraftChange,
  onSubmit,
  selectableAccounts,
  voucher,
}: {
  canManageVouchers: boolean;
  draft: VoucherDraft;
  isSaving: boolean;
  mode: 'create' | 'edit' | 'view';
  onClose: () => void;
  onDraftChange: (draft: VoucherDraft) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  selectableAccounts: SelectableAccount[];
  voucher?: VoucherDetail;
}) {
  const isReadOnly = mode === 'view' || voucher?.status === 'POSTED';
  const accountOptions = useMemo(() => {
    const options = new Map(
      selectableAccounts.map((account) => [account.id, account]),
    );

    voucher?.lines.forEach((line) => {
      if (!options.has(line.account.id)) {
        options.set(line.account.id, {
          code: line.account.code,
          id: line.account.id,
          name: line.account.name,
        });
      }
    });

    return [...options.values()].sort((left, right) =>
      left.code.localeCompare(right.code),
    );
  }, [selectableAccounts, voucher?.lines]);
  const totals = calculateDraftTotals(draft);
  const balanceDifference = Math.abs(totals.debit - totals.credit);
  const validationMessage = validateDraft(draft);

  const updateLine = (
    key: string,
    updates: Partial<Omit<VoucherLineDraft, 'key'>>,
  ) => {
    onDraftChange({
      ...draft,
      lines: draft.lines.map((line) =>
        line.key === key ? { ...line, ...updates } : line,
      ),
    });
  };

  const removeLine = (key: string) => {
    if (draft.lines.length <= 2) {
      return;
    }

    onDraftChange({
      ...draft,
      lines: draft.lines.filter((line) => line.key !== key),
    });
  };

  return (
    <div className="modal-backdrop" role="presentation">
      <form className="modal-panel voucher-modal" onSubmit={onSubmit}>
        <div className="modal-heading">
          <div>
            <p className="eyebrow">
              {mode === 'create'
                ? 'Create voucher'
                : isReadOnly
                  ? 'View voucher'
                  : 'Edit voucher'}
            </p>
            <h3>{voucher?.voucherNo ?? 'New journal voucher'}</h3>
          </div>
          <button className="secondary-action" onClick={onClose} type="button">
            Close
          </button>
        </div>

        <div className="form-grid-two">
          <label>
            Voucher date
            <input
              disabled={isReadOnly}
              onChange={(event) =>
                onDraftChange({ ...draft, voucherDate: event.target.value })
              }
              required
              type="date"
              value={draft.voucherDate}
            />
          </label>
          <label>
            Status
            <input disabled readOnly value={voucher?.status ?? 'DRAFT'} />
          </label>
        </div>

        <label>
          Narration
          <input
            disabled={isReadOnly}
            onChange={(event) =>
              onDraftChange({ ...draft, narration: event.target.value })
            }
            placeholder="Short description of this entry"
            value={draft.narration}
          />
        </label>

        <div className="voucher-lines">
          <div className="voucher-lines-header">
            <span>Account</span>
            <span>Description</span>
            <span>Debit</span>
            <span>Credit</span>
            <span aria-label="Actions" />
          </div>

          {draft.lines.map((line) => (
            <div className="voucher-line-row" key={line.key}>
              <select
                disabled={isReadOnly}
                onChange={(event) =>
                  updateLine(line.key, { accountId: event.target.value })
                }
                required
                value={line.accountId}
              >
                <option value="">Select account</option>
                {accountOptions.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.code} - {account.name}
                  </option>
                ))}
              </select>
              <input
                disabled={isReadOnly}
                onChange={(event) =>
                  updateLine(line.key, { description: event.target.value })
                }
                placeholder="Line description"
                value={line.description}
              />
              <input
                disabled={isReadOnly || Boolean(line.credit.trim())}
                inputMode="decimal"
                onChange={(event) =>
                  updateLine(line.key, { debit: event.target.value })
                }
                placeholder="0.00"
                value={line.debit}
              />
              <input
                disabled={isReadOnly || Boolean(line.debit.trim())}
                inputMode="decimal"
                onChange={(event) =>
                  updateLine(line.key, { credit: event.target.value })
                }
                placeholder="0.00"
                value={line.credit}
              />
              <button
                className="secondary-action"
                disabled={isReadOnly || draft.lines.length <= 2}
                onClick={() => removeLine(line.key)}
                type="button"
              >
                Remove
              </button>
            </div>
          ))}
        </div>

        {isReadOnly ? null : (
          <button
            className="secondary-action"
            onClick={() =>
              onDraftChange({ ...draft, lines: [...draft.lines, newLine()] })
            }
            type="button"
          >
            Add Line
          </button>
        )}

        <div className="voucher-totals" role="status">
          <span>Debit: {centsToMoney(totals.debit)}</span>
          <span>Credit: {centsToMoney(totals.credit)}</span>
          <strong>
            {balanceDifference === 0
              ? 'Balanced'
              : `Difference: ${centsToMoney(balanceDifference)}`}
          </strong>
        </div>

        {validationMessage && !isReadOnly ? (
          <p className="form-hint">{validationMessage}</p>
        ) : null}
        {!selectableAccounts.length && !isReadOnly ? (
          <p className="form-hint">
            No active postable accounts are available for voucher lines.
          </p>
        ) : null}

        <div className="modal-actions">
          {isReadOnly ? null : (
            <button
              disabled={
                !canManageVouchers ||
                isSaving ||
                Boolean(validationMessage) ||
                !selectableAccounts.length
              }
              type="submit"
            >
              {isSaving
                ? 'Saving...'
                : mode === 'edit'
                  ? 'Save changes'
                  : 'Create voucher'}
            </button>
          )}
          <button className="secondary-action" onClick={onClose} type="button">
            {isReadOnly ? 'Done' : 'Cancel'}
          </button>
        </div>
      </form>
    </div>
  );
}
