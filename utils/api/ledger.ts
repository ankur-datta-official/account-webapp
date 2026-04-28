import type { AccountStatus, NormalBalance } from '@/utils/api/accounts';
import { apiRequest } from '@/utils/api/client';

export type BalanceSide = NormalBalance | 'ZERO';

export type LedgerResponse = {
  account: {
    id: string;
    code: string;
    name: string;
    normalBalance: NormalBalance;
    status: AccountStatus;
    isPostable: boolean;
  };
  filters: {
    from: string;
    to: string;
  };
  summary: {
    openingBalance: string;
    openingBalanceSide: BalanceSide;
    periodDebit: string;
    periodCredit: string;
    closingBalance: string;
    closingBalanceSide: BalanceSide;
  };
  rows: Array<{
    voucherId: string;
    voucherNo: string;
    voucherDate: string;
    narration: string | null;
    lineDescription: string | null;
    debit: string;
    credit: string;
    runningBalance: string;
    runningBalanceSide: BalanceSide;
  }>;
};

export type LedgerFilters = {
  accountId: string;
  from: string;
  to: string;
};

export const ledgerApi = {
  getLedger: ({ accountId, from, to }: LedgerFilters) => {
    const params = new URLSearchParams({ accountId, from, to });

    return apiRequest<LedgerResponse>(`/ledger?${params.toString()}`);
  },
};
