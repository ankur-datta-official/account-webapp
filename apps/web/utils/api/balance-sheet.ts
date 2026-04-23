import type { AccountStatus } from '@/utils/api/accounts';
import { apiRequest } from '@/utils/api/client';

export type BalanceSheetRow = {
  accountId: string | null;
  accountCode: string;
  accountName: string;
  status: AccountStatus | 'SYSTEM';
  amount: string;
  isSystemRow?: boolean;
};

export type BalanceSheetSection = {
  total: string;
  rows: BalanceSheetRow[];
};

export type BalanceSheetResponse = {
  filters: {
    asOf: string;
  };
  summary: {
    totalAssets: string;
    totalLiabilities: string;
    totalEquity: string;
    totalLiabilitiesAndEquity: string;
    difference: string;
    isBalanced: boolean;
  };
  assets: BalanceSheetSection;
  liabilities: BalanceSheetSection;
  equity: BalanceSheetSection;
};

export const balanceSheetApi = {
  getBalanceSheet: (asOf: string) => {
    const params = new URLSearchParams({ asOf });

    return apiRequest<BalanceSheetResponse>(
      `/balance-sheet?${params.toString()}`,
    );
  },
};
