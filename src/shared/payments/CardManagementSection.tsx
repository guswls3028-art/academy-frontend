import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { isAxiosError } from "axios";
import { useConfirm } from "@/shared/ui/confirm/useConfirm";
import { subscriptionQueryKeys } from "@/shared/api/queryKeys/subscription";
import { formatKRW } from "@/shared/product/fees/feesFormat";
import type { BillingReturn } from "./billingCallback";
import {
  fetchCards, deleteCard, registerCard, registrationTerms, hasUpcomingPeriod, type BillingCard, type SubscriptionInfo,
} from "./subscription";
import styles from "./CardManagementSection.module.css";

type Props = { subscription: SubscriptionInfo; target: BillingReturn };

// These fields come only from the owner's subscription. Never infer enrollment
// from AUTO_CARD, which is also the legacy default for an unconfigured tenant.
export default function CardManagementSection({ subscription, target }: Props) {
  const enrolled = subscription.auto_billing_enrolled === true;
  const renewing = hasUpcomingPeriod(subscription);
  const available = renewing && subscription.card_registration_available === true;
  if (!available && !enrolled && subscription.has_saved_card !== true) return null;

  const terms = renewing && (available || enrolled) ? registrationTerms(subscription) : null;
  return (
    <Cards
      key={[subscription.tenant_code, enrolled, terms?.monthly_total_amount, terms?.next_period_start].join(":")}
      target={target}
      enrolled={enrolled}
      renewing={renewing}
      available={available}
      terms={terms}
    />
  );
}

type Terms = ReturnType<typeof registrationTerms>;

function Cards({ target, enrolled, renewing, available, terms }: {
  target: BillingReturn;
  enrolled: boolean;
  available: boolean;
  renewing: boolean;
  terms: Terms;
}) {
  const client = useQueryClient();
  const confirm = useConfirm();
  const [consented, setConsented] = useState(false);
  const cards = useQuery({
    queryKey: subscriptionQueryKeys.cards,
    queryFn: fetchCards,
    retry: 1,
  });
  const refresh = () => Promise.all(Object.values(subscriptionQueryKeys).map(
    queryKey => client.invalidateQueries({ queryKey }),
  ));

  const remove = useMutation({
    mutationFn: deleteCard,
    onSuccess: refresh,
    retry: false,
  });

  const registration = useMutation({
    mutationFn: (quote: NonNullable<Terms>) => registerCard(quote, target),
    onError: async (error) => {
      if (isAxiosError(error) && error.response?.status === 409) {
        setConsented(false);
        await refresh();
      }
    },
    retry: false,
  });

  const busy = remove.isPending || registration.isPending;
  async function handleDelete(card: BillingCard) {
    const ok = await confirm({
      title: "카드 삭제",
      message: `${card.card_company} ${card.card_number_masked}\n` +
        (enrolled && renewing ? "자동결제가 중단되고 계좌이체로 변경됩니다. 카드를 삭제하시겠습니까?" : "저장된 카드를 삭제하시겠습니까?"),
      confirmText: "카드 삭제",
      cancelText: "취소",
      danger: true,
    });
    if (ok) remove.mutate(card.id);
  }

  const active = cards.data?.filter(card => card.is_active);
  const conflict = isAxiosError(registration.error) && registration.error.response?.status === 409;

  return (
    <section className={styles.section} aria-label="카드 자동결제">
      <h3>{enrolled && !renewing ? "등록된 카드" : enrolled ? "카드 자동결제 이용 중" : "카드 자동결제"}</h3>
      {cards.isLoading ? <p role="status">카드 정보를 불러오는 중입니다.</p>
        : cards.isError || (enrolled && !active?.length) ? (
          <div role="alert" className={styles.problem}>
            <span>카드 정보를 불러오지 못했습니다.</span>
            <button type="button" onClick={() => void refresh()} disabled={cards.isFetching}>다시 시도</button>
          </div>
        ) : (
          <>
            {active?.map(card => (
              <div key={card.id} className={styles.row}>
                <span>{card.card_company} <strong>{card.card_number_masked}</strong></span>
                <button type="button" disabled={busy} onClick={() => void handleDelete(card)}>
                  {remove.isPending && remove.variables === card.id ? "삭제 중…" : "카드 삭제"}
                </button>
              </div>
            ))}
            {remove.isError && <p role="alert">카드를 삭제하지 못했습니다. 잠시 후 다시 시도해 주세요.</p>}
            {enrolled && !renewing ? (
              <p>다음 자동결제 일정이 없습니다. 카드 삭제 시 구독 상태는 변경되지 않습니다.</p>
            ) : enrolled && terms ? (
              <>
                <p><strong>다음 자동결제 {terms.next_period_start} · {formatKRW(terms.monthly_total_amount)}</strong> (부가세 포함)</p>
                <p>매월 결제합니다. 카드를 삭제하면 계좌이체로 변경됩니다.</p>
              </>
            ) : !available && !enrolled ? (
              <p>저장한 카드로 자동결제하지 않습니다. 계좌이체로 납부해 주세요.</p>
            ) : terms ? (
              <>
                <p><strong>{terms.next_period_start}부터 매월 {formatKRW(terms.monthly_total_amount)}</strong> (부가세 포함)</p>
                <p>등록 시에는 결제되지 않습니다. 미납액이 있다면 계좌이체로 납부해 주세요.</p>
                <p>등록한 카드를 삭제하면 자동결제가 중단됩니다.</p>
                <div className={styles.actions}>
                  <label>
                    <input type="checkbox" checked={consented} disabled={busy}
                      onChange={event => setConsented(event.currentTarget.checked)} />
                    위 금액과 일정에 따라 매월 자동결제하는 데 동의합니다.
                  </label>
                  <button type="button" className={styles.register} disabled={!consented || busy}
                    onClick={() => registration.mutate(terms)}>
                    {registration.isPending ? "인증 준비 중…" : "카드 등록"}
                  </button>
                </div>
                {registration.isError && (
                  <p role="alert">
                    {conflict
                      ? "구독 조건이 변경되었거나 처리 중인 청구서가 있습니다. 결제 내역을 확인한 뒤 다시 동의해 주세요."
                      : "카드 인증을 시작하지 못했습니다. 잠시 후 다시 시도해 주세요."}
                  </p>
                )}
              </>
            ) : (
              <div className={styles.problem} role="alert">
                결제 금액과 적용일을 확인할 수 없습니다.
                <button type="button" onClick={() => void refresh()}>다시 시도</button>
              </div>
            )}
          </>
        )}
    </section>
  );
}
