'use client';

import type { CSSProperties, FormEvent } from 'react';
import { useEffect, useMemo, useState } from 'react';

import { useAuthContext } from '@/components/dashboard/auth-context';
import {
  accountsApi,
  type Account,
  type AccountCategory,
  type AccountInput,
  type AccountStatus,
  type NormalBalance,
} from '@/utils/api/accounts';
import { canAccess, getUserAccess } from '@/utils/rbac/access';

type CategoryFilter = 'ALL' | AccountCategory;
type ModalState =
  | { type: 'create'; parentId?: string }
  | { type: 'edit'; account: Account }
  | null;

type AccountRow = Account & {
  depth: number;
};

const categories: AccountCategory[] = [
  'ASSET',
  'LIABILITY',
  'EQUITY',
  'INCOME',
  'EXPENSE',
];
const normalBalances: NormalBalance[] = ['DEBIT', 'CREDIT'];
const accountStatuses: AccountStatus[] = ['ACTIVE', 'INACTIVE'];

const categoryLabels: Record<AccountCategory, string> = {
  ASSET: 'Asset',
  LIABILITY: 'Liability',
  EQUITY: 'Equity',
  INCOME: 'Income',
  EXPENSE: 'Expense',
};

const defaultRootNames: Record<AccountCategory, string> = {
  ASSET: 'Assets',
  LIABILITY: 'Liabilities',
  EQUITY: 'Equity',
  INCOME: 'Income',
  EXPENSE: 'Expense',
};

const normalBalanceLabels: Record<NormalBalance, string> = {
  DEBIT: 'Debit',
  CREDIT: 'Credit',
};

const includesQuery = (value: string | null | undefined, query: string) =>
  value?.toLowerCase().includes(query.toLowerCase()) ?? false;

const normalizeName = (value: string) => value.trim().toLowerCase();

const friendlyAccountError = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : '';

  if (message.includes('Account code must be unique')) {
    return 'That account code already exists. Use a unique code for this organization.';
  }

  if (message.includes('Parent account category must match')) {
    return 'Child accounts must use the same type as their parent.';
  }

  if (message.includes('Parent account must be active')) {
    return 'Choose an active parent account before saving.';
  }

  if (message.includes('Accounts with children cannot be postable')) {
    return 'Accounts with child accounts must stay non-postable.';
  }

  if (message.includes('Deactivate child accounts first')) {
    return 'Deactivate child accounts before deactivating this parent account.';
  }

  if (message.includes('Account hierarchy cannot contain a cycle')) {
    return 'That parent choice would create an invalid account hierarchy.';
  }

  if (
    message.includes('Admin access required') ||
    message.includes('Forbidden')
  ) {
    return 'You do not have permission to manage chart accounts.';
  }

  return fallback;
};

const buildChildrenMap = (accounts: Account[]) => {
  const childrenByParent = new Map<string | null, Account[]>();
  const accountIds = new Set(accounts.map((account) => account.id));

  accounts.forEach((account) => {
    const parentKey =
      account.parentId && accountIds.has(account.parentId)
        ? account.parentId
        : null;
    const siblings = childrenByParent.get(parentKey) ?? [];
    siblings.push(account);
    childrenByParent.set(parentKey, siblings);
  });

  childrenByParent.forEach((siblings) => {
    siblings.sort((left, right) => left.code.localeCompare(right.code));
  });

  return childrenByParent;
};

const flattenAccounts = (accounts: Account[]) => {
  const childrenByParent = buildChildrenMap(accounts);
  const rows: AccountRow[] = [];

  const visit = (account: Account, depth: number) => {
    rows.push({ ...account, depth });

    childrenByParent.get(account.id)?.forEach((child) => visit(child, depth + 1));
  };

  childrenByParent.get(null)?.forEach((account) => visit(account, 0));

  return rows;
};

const collectDescendantIds = (accounts: Account[], rootId: string) => {
  const childrenByParent = buildChildrenMap(accounts);
  const descendants = new Set<string>();
  const queue = [rootId];

  while (queue.length) {
    const current = queue.pop();
    if (!current) {
      continue;
    }

    const children = childrenByParent.get(current) ?? [];

    children.forEach((child) => {
      if (!descendants.has(child.id)) {
        descendants.add(child.id);
        queue.push(child.id);
      }
    });
  }

  return descendants;
};

const hasAllDefaultRootGroups = (accounts: Account[]) => {
  return categories.every((category) =>
    accounts.some(
      (account) =>
        !account.parentId &&
        account.category === category &&
        normalizeName(account.name) === normalizeName(defaultRootNames[category]),
    ),
  );
};

const makeIndentLabel = (depth: number) =>
  depth > 0 ? `${'--'.repeat(Math.min(depth, 6))} ` : '';

export function AccountsManagement() {
  const { me } = useAuthContext();
  const userAccess = getUserAccess(me);
  const canManageAccounts = canAccess(userAccess, {
    roles: ['admin', 'owner'],
  });

  const [accounts, setAccounts] = useState<Account[]>([]);
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>('ALL');
  const [modal, setModal] = useState<ModalState>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const accountRows = useMemo(() => flattenAccounts(accounts), [accounts]);
  const missingDefaultRoots = useMemo(
    () => accounts.length > 0 && !hasAllDefaultRootGroups(accounts),
    [accounts],
  );

  const filteredRows = useMemo(
    () =>
      accountRows.filter((account) => {
        const matchesCategory =
          categoryFilter === 'ALL' || account.category === categoryFilter;
        const matchesQuery =
          !query ||
          includesQuery(account.code, query) ||
          includesQuery(account.name, query) ||
          includesQuery(categoryLabels[account.category], query) ||
          includesQuery(account.parent?.name, query) ||
          includesQuery(account.parent?.code, query);

        return matchesCategory && matchesQuery;
      }),
    [accountRows, categoryFilter, query],
  );

  const loadAccounts = async () => {
    setIsLoading(true);
    setError(null);

    try {
      setAccounts(await accountsApi.listAccounts());
    } catch (loadError) {
      setError(
        friendlyAccountError(
          loadError,
          'Unable to load chart of accounts. Please try again.',
        ),
      );
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadAccounts();
  }, []);

  const handleBootstrap = async () => {
    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const updated = await accountsApi.bootstrapAccounts();
      setAccounts(updated);
      setMessage('Default account groups created.');
    } catch (bootstrapError) {
      setError(
        friendlyAccountError(
          bootstrapError,
          'Unable to create default account groups. Please try again.',
        ),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const upsertLocalAccount = (updatedAccount: Account) => {
    setAccounts((currentAccounts) => {
      const exists = currentAccounts.some(
        (account) => account.id === updatedAccount.id,
      );

      if (!exists) {
        return [...currentAccounts, updatedAccount];
      }

      return currentAccounts.map((account) =>
        account.id === updatedAccount.id ? updatedAccount : account,
      );
    });
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (!modal) {
      return;
    }

    const form = new FormData(event.currentTarget);
    const parentId = String(form.get('parentId') ?? '') || null;
    const parent = parentId ? accounts.find((item) => item.id === parentId) : null;
    const body: AccountInput = {
      code: String(form.get('code') ?? '').trim(),
      name: String(form.get('name') ?? '').trim(),
      category: (parent?.category ??
        (String(form.get('category') ?? 'ASSET') as AccountCategory)) as AccountCategory,
      parentId,
      normalBalance: (parent?.normalBalance ??
        (String(form.get('normalBalance') ?? 'DEBIT') as NormalBalance)) as NormalBalance,
      isPostable: form.get('isPostable') === 'on',
      status: String(form.get('status') ?? 'ACTIVE') as AccountStatus,
    };

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const savedAccount =
        modal.type === 'create'
          ? await accountsApi.createAccount(body)
          : await accountsApi.updateAccount(modal.account.id, body);

      upsertLocalAccount(savedAccount);
      setMessage(
        modal.type === 'create'
          ? 'Account created.'
          : 'Account updated.',
      );
      setModal(null);
    } catch (saveError) {
      setError(
        friendlyAccountError(
          saveError,
          modal.type === 'create'
            ? 'Unable to create account. Check the details and try again.'
            : 'Unable to update account. Please try again.',
        ),
      );
    } finally {
      setIsSaving(false);
    }
  };

  const toggleAccountStatus = async (account: Account) => {
    const nextStatus: AccountStatus =
      account.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';

    setIsSaving(true);
    setError(null);
    setMessage(null);

    try {
      const updated = await accountsApi.updateAccount(account.id, {
        status: nextStatus,
      });
      upsertLocalAccount(updated);
      setMessage(
        nextStatus === 'ACTIVE' ? 'Account activated.' : 'Account deactivated.',
      );
    } catch (statusError) {
      setError(
        friendlyAccountError(
          statusError,
          nextStatus === 'ACTIVE'
            ? 'Unable to activate account.'
            : 'Unable to deactivate account.',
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
          <h2>Chart of Accounts</h2>
        </div>
        <p>
          Define the account structure used across postings, ledgers, and future
          reports.
        </p>
      </section>

      <section className="workspace-section accounts-workspace">
        <div className="users-header">
          <div>
            <h3>Accounts</h3>
            <p>Maintain account codes, hierarchy, category, and posting rules.</p>
          </div>
          <button
            disabled={!canManageAccounts || isLoading}
            onClick={() => setModal({ type: 'create' })}
            type="button"
          >
            Add Account
          </button>
        </div>

        {missingDefaultRoots && canManageAccounts ? (
          <div className="inline-alert" role="status">
            <p>
              Standard top-level groups are missing. Create default Assets,
              Liabilities, Equity, Income, and Expense groups.
            </p>
            <button
              className="secondary-action"
              disabled={isSaving}
              onClick={() => void handleBootstrap()}
              type="button"
            >
              {isSaving ? 'Creating...' : 'Create default groups'}
            </button>
          </div>
        ) : null}

        <div className="accounts-toolbar">
          <label>
            <span>Search</span>
            <input
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search code, name, category, or parent"
              type="search"
              value={query}
            />
          </label>

          <label>
            <span>Type</span>
            <select
              onChange={(event) =>
                setCategoryFilter(event.target.value as CategoryFilter)
              }
              value={categoryFilter}
            >
              <option value="ALL">All types</option>
              {categories.map((category) => (
                <option key={category} value={category}>
                  {categoryLabels[category]}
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
              onClick={() => void loadAccounts()}
              type="button"
            >
              Retry
            </button>
          </div>
        ) : null}

        {isLoading ? (
          <div className="state-panel">
            <p className="eyebrow">Loading</p>
            <h3>Loading accounts...</h3>
          </div>
        ) : filteredRows.length ? (
          <div className="accounts-table" role="table" aria-label="Chart of accounts">
            <div className="accounts-table-header" role="row">
              <span role="columnheader">Code</span>
              <span role="columnheader">Account name</span>
              <span role="columnheader">Type</span>
              <span role="columnheader">Parent</span>
              <span role="columnheader">Normal</span>
              <span role="columnheader">Postable</span>
              <span role="columnheader">Status</span>
              <span role="columnheader">Actions</span>
            </div>

            {filteredRows.map((account) => (
              <article className="accounts-table-row" role="row" key={account.id}>
                <div role="cell" data-label="Code">
                  <strong>{account.code}</strong>
                </div>
                <div
                  className={
                    account.depth === 0
                      ? 'account-name-cell root'
                      : 'account-name-cell child'
                  }
                  role="cell"
                  data-label="Account name"
                  style={{ '--account-depth': account.depth } as CSSProperties}
                >
                  <span className="account-tree" aria-hidden="true" />
                  <strong>{account.name}</strong>
                </div>
                <div role="cell" data-label="Type">
                  {categoryLabels[account.category]}
                </div>
                <div role="cell" data-label="Parent">
                  {account.parent
                    ? `${account.parent.code} - ${account.parent.name}`
                    : 'Top level'}
                </div>
                <div role="cell" data-label="Normal">
                  {normalBalanceLabels[account.normalBalance]}
                </div>
                <div role="cell" data-label="Postable">
                  {account.isPostable ? 'Yes' : 'No'}
                </div>
                <div role="cell" data-label="Status">
                  <span className={`status-pill ${account.status.toLowerCase()}`}>
                    {account.status}
                  </span>
                </div>
                <div className="account-actions" role="cell" data-label="Actions">
                  <button
                    className="secondary-action"
                    disabled={!canManageAccounts || isSaving}
                    onClick={() => setModal({ type: 'edit', account })}
                    type="button"
                  >
                    Edit
                  </button>
                  <button
                    className="secondary-action"
                    disabled={!canManageAccounts || isSaving || account.status !== 'ACTIVE'}
                    onClick={() =>
                      setModal({
                        type: 'create',
                        parentId: account.id,
                      })
                    }
                    type="button"
                  >
                    Add Child
                  </button>
                  <button
                    className="secondary-action"
                    disabled={!canManageAccounts || isSaving}
                    onClick={() => void toggleAccountStatus(account)}
                    type="button"
                  >
                    {account.status === 'ACTIVE' ? 'Deactivate' : 'Activate'}
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="state-panel">
            <p className="eyebrow">No accounts</p>
            <h3>No matching accounts found</h3>
            <p>
              Add an account or adjust your search to build the chart structure.
            </p>
          </div>
        )}
      </section>

      {modal ? (
        <AccountModal
          accounts={accounts}
          canManageAccounts={canManageAccounts}
          isSaving={isSaving}
          modal={modal}
          onClose={() => setModal(null)}
          onSubmit={handleSubmit}
        />
      ) : null}
    </div>
  );
}

function AccountModal({
  accounts,
  canManageAccounts,
  isSaving,
  modal,
  onClose,
  onSubmit,
}: {
  accounts: Account[];
  canManageAccounts: boolean;
  isSaving: boolean;
  modal: Exclude<ModalState, null>;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const account = modal.type === 'edit' ? modal.account : undefined;
  const descendantIds = account ? collectDescendantIds(accounts, account.id) : null;
  const excludedIds = new Set<string>([account?.id ?? '']);

  if (descendantIds) {
    descendantIds.forEach((id) => excludedIds.add(id));
  }

  const parentOptions = flattenAccounts(accounts).filter(
    (item) => !excludedIds.has(item.id),
  );
  const presetParentId = modal.type === 'create' ? modal.parentId : undefined;
  const presetParent = presetParentId
    ? accounts.find((item) => item.id === presetParentId)
    : undefined;

  return (
    <div className="modal-backdrop" role="presentation">
      <form className="modal-panel account-modal" onSubmit={onSubmit}>
        <div className="modal-heading">
          <div>
            <p className="eyebrow">
              {modal.type === 'edit' ? 'Edit account' : 'Create account'}
            </p>
            <h3>{account?.name ?? 'New chart account'}</h3>
          </div>
          <button className="secondary-action" onClick={onClose} type="button">
            Close
          </button>
        </div>

        {presetParent && modal.type === 'create' ? (
          <div className="preset-parent">
            <p className="eyebrow">Parent account</p>
            <p>
              <strong>
                {presetParent.code} - {presetParent.name}
              </strong>
            </p>
            <input name="parentId" type="hidden" value={presetParent.id} />
            <input name="category" type="hidden" value={presetParent.category} />
            <input
              name="normalBalance"
              type="hidden"
              value={presetParent.normalBalance}
            />
          </div>
        ) : null}

        <div className="form-grid-two">
          <label>
            Code
            <input
              defaultValue={account?.code}
              name="code"
              placeholder="1000"
              required
            />
          </label>
          <label>
            Name
            <input
              defaultValue={account?.name}
              name="name"
              placeholder="Cash and bank"
              required
            />
          </label>
        </div>

        <div className="form-grid-two">
          <label>
            Type
            <select
              defaultValue={account?.category ?? presetParent?.category ?? 'ASSET'}
              disabled={Boolean(presetParent)}
              name={presetParent ? undefined : 'category'}
            >
              {categories.map((category) => (
                <option key={category} value={category}>
                  {categoryLabels[category]}
                </option>
              ))}
            </select>
          </label>
          <label>
            Normal balance
            <select
              defaultValue={account?.normalBalance ?? presetParent?.normalBalance ?? 'DEBIT'}
              disabled={Boolean(presetParent)}
              name={presetParent ? undefined : 'normalBalance'}
            >
              {normalBalances.map((balance) => (
                <option key={balance} value={balance}>
                  {normalBalanceLabels[balance]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label>
          Parent account
          <select
            defaultValue={account?.parentId ?? presetParentId ?? ''}
            disabled={Boolean(presetParent)}
            name={presetParent ? undefined : 'parentId'}
          >
            <option value="">Top level account</option>
            {parentOptions.map((parent) => (
              <option key={parent.id} value={parent.id}>
                {makeIndentLabel(parent.depth)}
                {parent.code} - {parent.name}
              </option>
            ))}
          </select>
        </label>

        <div className="form-grid-two">
          <label>
            Status
            <select defaultValue={account?.status ?? 'ACTIVE'} name="status">
              {accountStatuses.map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </label>
          <label className="checkbox-field">
            <input
              defaultChecked={account?.isPostable ?? true}
              name="isPostable"
              type="checkbox"
            />
            Postable account
          </label>
        </div>

        <div className="modal-actions">
          <button disabled={!canManageAccounts || isSaving} type="submit">
            {isSaving
              ? 'Saving...'
              : modal.type === 'edit'
                ? 'Save changes'
                : 'Create account'}
          </button>
          <button className="secondary-action" onClick={onClose} type="button">
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
