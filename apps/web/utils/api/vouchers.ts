import { apiRequest } from '@/utils/api/client';

export type VoucherStatus = 'DRAFT' | 'POSTED';

export type VoucherSummary = {
  id: string;
  voucherNo: string;
  voucherDate: string;
  narration: string | null;
  status: VoucherStatus;
  postedAt: string | null;
  createdAt: string;
  totalDebit: string;
  totalCredit: string;
  totalAmount: string;
  lineCount: number;
};

export type VoucherLine = {
  id: string;
  accountId: string;
  description: string | null;
  debit: string;
  credit: string;
  lineNo: number;
  account: {
    id: string;
    code: string;
    name: string;
    status: string;
    isPostable: boolean;
  };
};

export type VoucherDetail = VoucherSummary & {
  organizationId: string;
  updatedAt: string;
  lines: VoucherLine[];
};

export type VoucherLineInput = {
  accountId: string;
  description?: string | null;
  debit: string;
  credit: string;
};

export type VoucherInput = {
  voucherDate: string;
  narration?: string | null;
  lines: VoucherLineInput[];
};

export const vouchersApi = {
  listVouchers: () => apiRequest<VoucherSummary[]>('/vouchers'),
  getVoucher: (id: string) => apiRequest<VoucherDetail>(`/vouchers/${id}`),
  createVoucher: (body: VoucherInput) =>
    apiRequest<VoucherDetail>('/vouchers', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateVoucher: (id: string, body: VoucherInput) =>
    apiRequest<VoucherDetail>(`/vouchers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  postVoucher: (id: string) =>
    apiRequest<VoucherDetail>(`/vouchers/${id}/post`, {
      method: 'POST',
    }),
};
