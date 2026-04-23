import type { AccountStatus } from '@/utils/api/accounts';
import { apiRequest } from '@/utils/api/client';

export type ProfitLossResultType = 'PROFIT' | 'LOSS' | 'BREAK_EVEN';

export type ProfitLossRow = {
  accountId: string;
  accountCode: string;
  accountName: string;
  status: AccountStatus;
  amount: string;
};

export type ProfitLossResponse = {
  filters: {
    from: string;
    to: string;
  };
  summary: {
    totalIncome: string;
    totalExpense: string;
    netAmount: string;
    resultType: ProfitLossResultType;
  };
  income: {
    total: string;
    rows: ProfitLossRow[];
  };
  expense: {
    total: string;
    rows: ProfitLossRow[];
  };
};

export type ProfitLossFilters = {
  from: string;
  to: string;
};

export const profitLossApi = {
  getProfitLoss: ({ from, to }: ProfitLossFilters) => {
    const params = new URLSearchParams({ from, to });

    return apiRequest<ProfitLossResponse>(
      `/profit-loss?${params.toString()}`,
    );
  },
};
