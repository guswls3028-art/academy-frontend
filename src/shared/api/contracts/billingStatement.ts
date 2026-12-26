import api from "@/shared/api/axios";

export const statementStatuses = {
  all: "전체", overdue: "기한 경과", open: "미납", review: "확인 대기",
  paid: "납부 완료", refunded: "환불", void: "취소",
};
export type StatementStatus = keyof typeof statementStatuses;
export type StatementFilters = { status: StatementStatus; q: string; from: string; to: string };

export type StatementTransaction = {
  status: string;
  amount: number;
  processed_at: string | null;
  refunded_amount: number;
  refunded_at: string | null;
};

export type StatementInvoice = {
  id: number;
  invoice_number: string;
  tenant_name: string;
  period_start: string;
  period_end: string;
  due_date: string;
  total_amount: number;
  supply_amount: number;
  tax_amount: number;
  billing_mode: string;
  status: string;
  created_at: string;
  paid_at: string | null;
  paid_amount: number;
  refunded_amount: number;
  notice_status: "SUBMITTED" | "CONFIRMED" | "REJECTED" | null;
  deposited_at: string | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  days_overdue: number;
  transactions: StatementTransaction[];
};

export type StatementSummary = {
  overdue_count: number; overdue_amount: number;
  review_count: number; review_amount: number;
  paid_amount: number; refunded_amount: number;
};
type StatementPage = {
  count: number;
  next: string | null;
  summary: StatementSummary;
  results: StatementInvoice[];
};

function validInvoice(row: StatementInvoice) {
  return row.invoice_number && row.period_start && row.period_end && row.due_date && row.status
    && [row.id, row.days_overdue, row.supply_amount, row.tax_amount,
      row.total_amount, row.paid_amount, row.refunded_amount].every(Number.isSafeInteger)
    && Array.isArray(row.transactions)
    && row.transactions.every(tx => tx.status && [tx.amount, tx.refunded_amount].every(Number.isSafeInteger));
}

export const billingStatementRoot = ["billing", "statement"] as const;
const statementKey = (tenant: string, userId: number, filters: StatementFilters, page: number) =>
  [...billingStatementRoot, tenant, userId, filters, page] as const;

export function statementQuery(tenant: string, userId: number, filters: StatementFilters, page: number) {
  return {
    queryKey: statementKey(tenant, userId, filters, page),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const { status, q, from, to } = filters;
      const { data } = await api.get<StatementPage>("/billing/statement/", {
        signal,
        params: { status, page, page_size: 8, q: q || undefined, from: from || undefined, to: to || undefined },
      });
      const totals = data?.summary;
      if (!totals || ![data.count, totals.overdue_count, totals.overdue_amount, totals.review_count,
        totals.review_amount, totals.paid_amount, totals.refunded_amount].every(Number.isSafeInteger)
        || !Array.isArray(data.results) || data.count < data.results.length
        || (data.count > 0 && !data.results.length) || !data.results.every(validInvoice)) {
        throw new Error("Invalid billing statement");
      }
      return data;
    },
    retry: false,
    refetchOnWindowFocus: "always" as const,
    refetchInterval: 120_000,
    gcTime: 0,
  };
}
