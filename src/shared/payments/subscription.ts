import api from "@/shared/api/axios";
import { withBillingReturn, type BillingReturn } from "./billingCallback";
import { requestBillingAuth } from "./tossBilling";

export type SubscriptionInfo = {
  card_registration_available?: boolean;
  auto_billing_enrolled?: boolean;
  has_saved_card?: boolean;
  plan: string;
  plan_display: string;
  monthly_price: number;
  monthly_supply_amount?: number;
  monthly_tax_amount?: number;
  monthly_total_amount?: number;
  monthly_price_includes_tax?: boolean;
  vat_rate_percent?: number | null;
  original_price: number;
  list_monthly_total_amount?: number;
  is_promo: boolean;
  discount_rate: number;
  has_lifetime_price_guarantee?: boolean;
  price_guarantee_code?: string | null;
  price_guarantee_label?: string | null;
  subscription_status: string;
  subscription_status_display: string;
  subscription_started_at: string | null;
  subscription_expires_at: string | null;
  service_access_expires_at?: string | null;
  grace_period_days?: number;
  grace_expires_at?: string | null;
  is_subscription_active: boolean;
  days_remaining: number | null;
  billing_email: string;
  billing_mode: string;
  cancel_at_period_end: boolean;
  canceled_at: string | null;
  tenant_code: string;
  tenant_name: string;
};

export async function fetchSubscription(): Promise<SubscriptionInfo> {
  const res = await api.get<SubscriptionInfo>("/core/subscription/");
  return res.data;
}

export type BillingCard = {
  id: number;
  card_company: string;
  card_number_masked: string;
  is_active: boolean;
  created_at: string;
};

export type CardRegistrationParams = {
  customerKey: string;
  clientKey: string;
  successUrl: string;
  failUrl: string;
};

/** 카드 삭제 */
export async function deleteCard(id: number): Promise<void> {
  await api.delete(`/billing/cards/${id}/`);
}

export function hasUpcomingPeriod(data: SubscriptionInfo) {
  return data.is_subscription_active && data.subscription_status === "active" && !data.cancel_at_period_end;
}

export function billingMethodLabel(data: SubscriptionInfo) {
  if (data.auto_billing_enrolled === true) return hasUpcomingPeriod(data) ? "카드 자동결제" : "카드 등록됨";
  return data.billing_mode === "INVOICE_REQUEST" ? "계좌이체 청구" : "계좌이체 선택 전";
}

export async function fetchCards(): Promise<BillingCard[]> {
  const { data } = await api.get("/billing/cards/");
  const cards = Array.isArray(data) ? data : data?.results;
  if (!Array.isArray(cards)) throw new Error("카드 목록을 확인할 수 없습니다.");
  return cards;
}

export function registrationTerms(data: SubscriptionInfo) {
  const amount = data.monthly_total_amount;
  const expiry = data.subscription_expires_at?.slice(0, 10);
  if (!expiry || !/^\d{4}-\d{2}-\d{2}$/.test(expiry) ||
      !amount || !Number.isSafeInteger(amount) || amount < 0) return null;
  // Advance a calendar date without interpreting it in the browser's timezone.
  const next = new Date(expiry + "T00:00:00Z");
  if (Number.isNaN(next.getTime()) || next.toISOString().slice(0, 10) !== expiry) return null;
  next.setUTCDate(next.getUTCDate() + 1);
  return { monthly_total_amount: amount, next_period_start: next.toISOString().slice(0, 10) };
}

export async function registerCard(terms: NonNullable<ReturnType<typeof registrationTerms>>, target: BillingReturn) {
  const { data } = await api.post<CardRegistrationParams>("/billing/card/register/prepare/", {
    consent: true, ...terms,
  });
  await requestBillingAuth({
    ...data,
    successUrl: withBillingReturn(data.successUrl, target, "success"),
    failUrl: withBillingReturn(data.failUrl, target, "fail"),
  });
}

export async function processCardCallback(params: { authKey: string; customerKey: string; state: string }) {
  await api.post("/billing/card/register/callback/", params);
}
