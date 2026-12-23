import { Checkbox, Input, InputNumber } from "antd";
import { useState } from "react";

import { bookingInstant, kstInput, windowLabel, type BookingRules } from "@/shared/clinic/bookingRules";

import styles from "./ClinicBookingRulesFields.module.css";

export function useBookingRuleDraft(
  edit: BookingRules | undefined, source: BookingRules | undefined,
  targets: number[], names: Map<number, string>, capacity: number,
) {
  // Never transfer absolute dates from a copied session.
  const [opens, setOpens] = useState(() => kstInput(edit?.booking_opens_at));
  const [closes, setCloses] = useState(() => kstInput(edit?.booking_closes_at));
  const [split, setSplit] = useState(Boolean(source?.lecture_limits?.length));
  const [counts, setCounts] = useState<Record<number, number>>(() => Object.fromEntries(
    (source?.lecture_limits ?? []).map((limit) => [limit.lecture_id, limit.max_participants]),
  ));
  const limits = split ? targets.map((lecture_id) => ({
    lecture_id, max_participants: counts[lecture_id] ?? 0,
  })) : [];
  const total = limits.reduce((sum, limit) => sum + limit.max_participants, 0);
  const error = opens && closes && opens >= closes ? "접수 마감을 시작보다 늦게 정해 주세요."
    : split && !targets.length ? "대상 조건에서 강의를 고르거나 강의별 정원을 꺼 주세요."
    : split && limits.some((row) => !Number.isInteger(row.max_participants) || row.max_participants < 1)
      ? "선택한 강의마다 정원을 한 명 이상 입력해 주세요."
    : split && total !== capacity ? "강의별 정원의 합을 전체 정원과 맞춰 주세요." : "";
  const input = {
    ...(opens || edit?.booking_opens_at ? { booking_opens_at: bookingInstant(opens, edit?.booking_opens_at) } : {}),
    ...(closes || edit?.booking_closes_at ? { booking_closes_at: bookingInstant(closes, edit?.booking_closes_at) } : {}),
    ...(split || edit?.lecture_limits?.length ? { lecture_limits: limits } : {}),
  };
  function summary(rules?: BookingRules) {
    if (!rules) return "";
    const seats = rules.lecture_limits?.map((limit) =>
      (names.get(limit.lecture_id) || "대상 강의") + " " + limit.max_participants + "명");
    return [windowLabel(rules), ...(seats ?? [])].filter(Boolean).join(" · ");
  }
  return {
    input, error, summary: summary(input), previous: summary(edit),
    fields: { opens, setOpens, closes, setCloses, split, setSplit, names, limits, total, capacity, error, setCounts },
    reset: () => { setOpens(""); setCloses(""); setSplit(false); setCounts({}); },
  };
}

export function ClinicBookingRulesFields(props: ReturnType<typeof useBookingRuleDraft>["fields"]) {
  const { opens, closes, split, limits, capacity, total, error } = props;
  return (
    <details className={styles.rules}>
      <summary>
        <span className="clinic-create__label">접수 기간 · 강의별 정원</span>
        <span className="clinic-create__filter-default">
          {opens || closes ? "기간 지정" : "학원 기본"} · {split ? total + " / " + capacity + "명" : "공통 정원"}
        </span>
      </summary>
      <div className={styles.body}>
        <div className={styles.dates}>
          <label>접수 시작
            <Input type="datetime-local" allowClear value={opens} onChange={(e) => props.setOpens(e.target.value)} />
          </label>
          <label>접수 마감
            <Input type="datetime-local" allowClear value={closes} onChange={(e) => props.setCloses(e.target.value)} />
          </label>
        </div>
        <p>한국 시간 기준으로 시작 시각부터 마감 직전까지 신청할 수 있습니다. 학원 마감 규칙도 함께 적용됩니다. 비워 두면 학원 규칙만 적용됩니다.</p>
        <Checkbox checked={split} onChange={(e) => props.setSplit(e.target.checked)}>강의별 정원 나누기</Checkbox>
        {split && <>
          <p>대상 조건에서 고른 강의마다 자리를 배정합니다. 다른 강의에 남은 자리는 사용할 수 없습니다.</p>
          {limits.map(({ lecture_id: id, max_participants: count }) => (
            <label key={id} className={styles.seat}>
              <span>{props.names.get(id) || "대상 강의"}</span>
              <InputNumber min={1} max={capacity} precision={0} value={count || null}
                aria-label={(props.names.get(id) || "대상 강의") + " 정원"}
                onChange={(next) => props.setCounts((prev) => ({ ...prev, [id]: Number(next) }))} />
            </label>
          ))}
          <strong aria-live="polite">배정 {total}명 / 전체 {capacity}명</strong>
        </>}
        {error && <div role="alert" className={styles.error}>{error}</div>}
      </div>
    </details>
  );
}
