import { apiRequest } from '@/utils/api/client';

export type DashboardNetResultType = 'PROFIT' | 'LOSS' | 'BREAK_EVEN';
export type DashboardVoucherStatus = 'DRAFT' | 'POSTED';

export type DashboardSummaryResponse = {
  basis: {
    asOf: string;
    periodFrom: string;
    periodTo: string;
  };
  financial: {
    totalAssets: string;
    totalLiabilities: string;
    totalEquity: string;
    totalLiabilitiesAndEquity: string;
    netAmount: string;
    netResultType: DashboardNetResultType;
  };
  operational: {
    totalAccounts: number;
    draftVouchers: number;
    postedVouchers: number;
  };
  trialBalance: {
    totalDebit: string;
    totalCredit: string;
    difference: string;
    isBalanced: boolean;
  };
  recentVouchers: Array<{
    id: string;
    voucherNo: string;
    voucherDate: string;
    status: DashboardVoucherStatus;
    totalAmount: string;
    narration: string | null;
  }>;
};

export const dashboardSummaryApi = {
  getSummary: () => apiRequest<DashboardSummaryResponse>('/dashboard/summary'),
};
