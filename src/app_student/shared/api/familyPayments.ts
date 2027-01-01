import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import studentApi from "@student/shared/api/student.api";
import { studentQueryKeys } from "@student/shared/api/queryKeys";

export interface Payment {
  id: number;
  invoice_number: string;
  amount: number;
  payment_method_display: string;
  public_receipt?: string | null;
  paid_at: string;
}

export function familyPayments(selectedStudentId: number | null) {
  return {
    queryKey: studentQueryKeys.feesPayments(selectedStudentId),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      if (selectedStudentId !== getParentStudentId()) throw new Error("선택한 자녀가 변경되었습니다.");
      const res = await studentApi.get<Payment[]>("/student/fees/payments/", { signal });
      if (selectedStudentId !== getParentStudentId()) throw new Error("선택한 자녀가 변경되었습니다.");
      return res.data;
    },
    staleTime: 0,
    refetchOnWindowFocus: true,
  };
}

export function recentPayments(payments: Payment[], now: number) {
  return payments.filter(row => {
    const age = now - Date.parse(row.paid_at);
    return age >= 0 && age < 7 * 24 * 60 * 60 * 1000;
  });
}
