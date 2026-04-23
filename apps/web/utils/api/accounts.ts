import { apiRequest } from '@/utils/api/client';

export type AccountCategory =
  | 'ASSET'
  | 'LIABILITY'
  | 'EQUITY'
  | 'INCOME'
  | 'EXPENSE';

export type NormalBalance = 'DEBIT' | 'CREDIT';
export type AccountStatus = 'ACTIVE' | 'INACTIVE';

export type Account = {
  id: string;
  organizationId: string;
  parentId: string | null;
  code: string;
  name: string;
  category: AccountCategory;
  normalBalance: NormalBalance;
  isPostable: boolean;
  status: AccountStatus;
  parent: {
    id: string;
    code: string;
    name: string;
  } | null;
};

export type AccountInput = {
  code: string;
  name: string;
  category: AccountCategory;
  parentId?: string | null;
  normalBalance: NormalBalance;
  isPostable: boolean;
  status: AccountStatus;
};

export const accountsApi = {
  listAccounts: () => apiRequest<Account[]>('/accounts'),
  bootstrapAccounts: () =>
    apiRequest<Account[]>('/accounts/bootstrap', { method: 'POST' }),
  createAccount: (body: AccountInput) =>
    apiRequest<Account>('/accounts', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateAccount: (id: string, body: Partial<AccountInput>) =>
    apiRequest<Account>(`/accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
};
