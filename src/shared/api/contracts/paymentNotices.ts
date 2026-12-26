import api from "@/shared/api/axios";

export type PaymentNotice = {
  tenant_name: string;
  period_start: string;
  period_end: string;
  due_date: string;
  total_amount: number;
  state: "UNPAID" | "SUBMITTED" | "REJECTED";
};

type NoticePage = { count: number; next: string | null; results: PaymentNotice[] };

export const paymentNoticeRoot = ["billing", "payment-notices"] as const;

function noticePageKey(path: string, tenant: string, userId: number, page: number) {
  return [...paymentNoticeRoot, path, tenant, userId, page] as const;
}

export function paymentNoticeQuery(platform: boolean, tenant: string, userId: number, page: number) {
  const path = platform ? "/billing/admin/payment-notices/" : "/billing/payment-notices/";
  return {
    queryKey: noticePageKey(path, tenant, userId, page),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const { data } = await api.get<NoticePage>(path, { signal, params: { page, page_size: 5 } });
      if (!Number.isInteger(data?.count) || !Array.isArray(data.results)
        || (data.count > 0 && !data.results.length)
        || data.results.some(row => !["UNPAID", "SUBMITTED", "REJECTED"].includes(row.state)
          || !Number.isSafeInteger(row.total_amount) || !row.period_start || !row.period_end || !row.due_date)) {
        throw new Error("Invalid payment notice response");
      }
      return data;
    },
    retry: false,
    refetchInterval: 120_000,
    refetchOnMount: "always" as const,
    refetchOnWindowFocus: "always" as const,
    gcTime: 0,
  };
}
