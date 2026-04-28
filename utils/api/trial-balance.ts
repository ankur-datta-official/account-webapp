import type { AccountStatus, NormalBalance } from '@/utils/api/accounts';
import { apiRequest } from '@/utils/api/client';

export type TrialBalanceResponse = {
  filters: {
    asOf: string;
  };
  summary: {
    totalDebit: string;
    totalCredit: string;
    difference: string;
    isBalanced: boolean;
  };
  rows: Array<{
    accountId: string;
    accountCode: string;
    accountName: string;
    normalBalance: NormalBalance;
    status: AccountStatus;
    debitBalance: string;
    creditBalance: string;
  }>;
};

export const trialBalanceApi = {
  getTrialBalance: (asOf: string) => {
    const params = new URLSearchParams({ asOf });

    return apiRequest<TrialBalanceResponse>(
      `/trial-balance?${params.toString()}`,
    );
  },
};
