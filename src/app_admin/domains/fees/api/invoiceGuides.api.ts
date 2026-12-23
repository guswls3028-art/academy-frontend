import api, { createAuthSessionBoundConfig } from "@/shared/api/axios";
import { readAuthTokenEnvelopeSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import type { FeePayment, InvoiceItem, StudentInvoice } from "./fees.api";

export type ManagedInvoice = Omit<StudentInvoice, "items" | "payments"> & {
  version?: string;
  has_textbooks?: boolean;
  can_remind?: boolean;
  active_reminder_at?: string | null;
  reminder_count?: number;
  reminder_history?: {
    at: string;
    amount: number;
    requested_by_id?: number | null;
    requested_by_name?: string | null;
  }[] | null;
  items?: (InvoiceItem & { is_textbook?: boolean; textbook_note?: string | null })[];
  payments?: (FeePayment & { public_receipt?: string | null })[];
};
export type DepositAccount = { version: string; bank: string; number: string; holder: string };
export type ReminderBatch = {
  request_id: string;
  items: { id: number; expected_version: string }[];
};

function scoped() {
  const session = readAuthTokenEnvelopeSafely();
  const tenant = getTenantCodeForApiRequest();
  if (!session || !tenant) throw new Error("로그인과 학원을 다시 확인해 주세요.");
  return createAuthSessionBoundConfig(session.generation, undefined, tenant);
}

const depositPath = "/fees/deposit-account/";

export async function fetchAccount() {
  const { data } = await api.get<DepositAccount>(depositPath, scoped());
  if (!data.version) throw new Error("계좌 설정을 불러오지 못했습니다.");
  return data;
}

export async function updateAccount({ version, ...values }: DepositAccount) {
  return (await api.put<DepositAccount>(depositPath, { ...values, expected_version: version }, scoped())).data;
}

export async function registerReminders(batch: ReminderBatch) {
  return (await api.post<{ count: number; replayed: boolean }>("/fees/invoices/reminders/", batch, scoped())).data;
}

export async function updateGuide(id: number, guide: {
  expected_version: string;
  items: { id: number; textbook_note: string }[];
  payments: { id: number; public_receipt: string }[];
  memo: string;
}) {
  return (await api.post<ManagedInvoice>(`/fees/invoices/${id}/guide/`, guide, scoped())).data;
}
