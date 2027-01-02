/* eslint-disable no-restricted-syntax */
// PATH: src/app_teacher/domains/profile/pages/BillingPage.tsx
// 요금제/구독 조회 — 현재 요금제, 상태, 남은 일수, 결제 예정일
import { useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { EmptyState , ICON } from "@/shared/ui/ds";
import { ChevronLeft, AlertCircle, Award } from "@teacher/shared/ui/Icons";
import { Card } from "@teacher/shared/ui/Card";
import { Badge } from "@teacher/shared/ui/Badge";
import { fetchSubscription, billingMethodLabel } from "@/shared/payments/subscription";
import CardManagementSection from "@/shared/payments/CardManagementSection";
import { formatBillingDate as formatDate, formatKRW as formatPrice } from "@/shared/product/fees/feesFormat";
import { resolveBillingAmounts } from "@/shared/product/billingAmounts";
import { teacherProfileQueryKeys } from "../queryKeys";

export default function BillingPage() {
  const navigate = useNavigate();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: teacherProfileQueryKeys.subscription,
    queryFn: fetchSubscription,
    staleTime: 30_000,
    retry: 1,
  });

  if (isLoading) return <EmptyState scope="panel" tone="loading" title="불러오는 중…" />;
  if (isError || !data) return <div role="alert">구독 정보를 불러오지 못했습니다. <button type="button" onClick={() => void refetch()}>다시 시도</button></div>;

  const isExpired = !data.is_subscription_active;
  const isGrace = data.subscription_status === "grace";
  const amounts = resolveBillingAmounts(data);
  const listTotalAmount = data.list_monthly_total_amount
    ?? resolveBillingAmounts({ monthly_price: data.original_price }).totalAmount;
  const daysLeft = data.days_remaining;
  const statusTone: "success" | "warning" | "danger" =
    data.subscription_status === "active" ? "success" :
    data.subscription_status === "grace" ? "warning" : "danger";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 py-0.5">
        <button onClick={() => navigate(-1)} className="flex p-1 cursor-pointer"
          style={{ background: "none", border: "none", color: "var(--tc-text-secondary)" }}>
          <ChevronLeft size={ICON.lg} />
        </button>
        <h1 className="text-[17px] font-bold flex-1" style={{ color: "var(--tc-text)" }}>결제 / 구독</h1>
      </div>

      <button type="button" className="text-left underline" onClick={() => navigate("/workspace/settings/billing")}>
        계좌이체 및 증빙 관리
      </button>

      {/* Expiry alert */}
      {isExpired && (
        <div style={{
          display: "flex", alignItems: "center", gap: 10,
          padding: "10px 12px", borderRadius: "var(--tc-radius)",
          background: "var(--tc-danger-bg)", border: "1px solid var(--tc-danger)",
        }}>
          <AlertCircle size={ICON.sm} style={{ color: "var(--tc-danger)", flexShrink: 0 }} />
          <div className="text-[12px]" style={{ color: "var(--tc-text)", lineHeight: 1.5 }}>
            <strong>구독이 만료되었습니다.</strong> 계좌이체 메뉴에서 결제 정보를 확인해 주세요.
          </div>
        </div>
      )}

      {/* Cancel reservation alert */}
      {data.cancel_at_period_end && !isExpired && (
        <div style={{
          display: "flex", alignItems: "center", gap: 10,
          padding: "10px 12px", borderRadius: "var(--tc-radius)",
          background: "var(--tc-warn-bg)", border: "1px solid var(--tc-warn)",
        }}>
          <AlertCircle size={ICON.sm} style={{ color: "var(--tc-warn)", flexShrink: 0 }} />
          <div className="text-[12px]" style={{ color: "var(--tc-text)", lineHeight: 1.5 }}>
            <strong>해지 예약됨.</strong> {formatDate(data.subscription_expires_at)}에 구독이 종료됩니다.
          </div>
        </div>
      )}

      {/* Plan card */}
      <Card>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Award size={ICON.md} style={{ color: "var(--tc-primary)" }} />
            <span className="text-[18px] font-bold" style={{ color: "var(--tc-text)" }}>{data.plan_display}</span>
          </div>
          <Badge tone={statusTone}>{data.subscription_status_display}</Badge>
        </div>

        <div className="mb-3">
          {data.has_lifetime_price_guarantee && data.price_guarantee_label ? (
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-[20px] font-bold" style={{ color: "var(--tc-text)" }}>
                월 {formatPrice(amounts.totalAmount)}
              </span>
              <Badge tone="success" size="xs">{data.price_guarantee_label}</Badge>
            </div>
          ) : data.is_promo && data.discount_rate > 0 ? (
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-[13px]" style={{ color: "var(--tc-text-muted)", textDecoration: "line-through" }}>
                월 {formatPrice(listTotalAmount)}
              </span>
              <span className="text-[20px] font-bold" style={{ color: "var(--tc-text)" }}>
                월 {formatPrice(amounts.totalAmount)}
              </span>
              <Badge tone="danger" size="xs">{data.discount_rate}% 할인</Badge>
            </div>
          ) : (
            <span className="text-[20px] font-bold" style={{ color: "var(--tc-text)" }}>
              월 {formatPrice(amounts.totalAmount)}
            </span>
          )}
        </div>

        <div className="flex flex-col gap-1.5" style={{ borderTop: "1px solid var(--tc-border-subtle)", paddingTop: 10 }}>
          <Row label="월 공급가" value={formatPrice(amounts.supplyAmount)} />
          <Row label="부가가치세" value={formatPrice(amounts.taxAmount)} />
          <Row label="월 결제 총액 (VAT 포함)" value={formatPrice(amounts.totalAmount)} />
          <Row label="구독 시작" value={formatDate(data.subscription_started_at)} />
          <Row label="구독 만료일" value={formatDate(data.subscription_expires_at)}
            valueColor={isExpired ? "var(--tc-danger)" : undefined} />
          {isGrace && (
            <Row
              label={`유예 이용 종료일${data.grace_period_days != null ? ` (${data.grace_period_days}일)` : ""}`}
              value={formatDate(data.grace_expires_at ?? data.service_access_expires_at ?? data.subscription_expires_at)}
              valueColor="var(--tc-warn)"
            />
          )}
          {daysLeft != null && (
            <Row
              label="남은 일수"
              // 1년 이상이면 일수 세부 생략 — 학원장에게 9,950일 같은 숫자는 의미 없음 (시각 검수 L-3).
              value={daysLeft >= 365 ? `약 ${Math.floor(daysLeft / 365)}년` : `${daysLeft.toLocaleString()}일`}
              valueColor={daysLeft < 7 ? "var(--tc-warn)" : daysLeft < 30 ? "var(--tc-text)" : "var(--tc-success)"}
            />
          )}
          <Row label="결제 방식" value={billingMethodLabel(data)} />
          {data.next_billing_at && <Row label="다음 결제" value={formatDate(data.next_billing_at)} />}
        </div>
      </Card>

      <CardManagementSection subscription={data} target="mobile" />

      {/* Tenant */}
      <Card>
        <div className="text-sm font-bold mb-2" style={{ color: "var(--tc-text)" }}>학원 정보</div>
        <div className="flex flex-col gap-1.5">
          <Row label="학원명" value={data.tenant_name} />
          <Row label="테넌트 코드" value={data.tenant_code} />
          <Row label="결제 이메일" value={data.billing_email || "-"} />
        </div>
      </Card>
    </div>
  );
}

function Row({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-[12px]" style={{ color: "var(--tc-text-muted)" }}>{label}</span>
      <span className="text-[13px] font-semibold" style={{ color: valueColor ?? "var(--tc-text)" }}>{value}</span>
    </div>
  );
}
