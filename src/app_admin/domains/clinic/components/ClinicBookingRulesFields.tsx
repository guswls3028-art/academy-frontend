import { Checkbox, Input, InputNumber } from "antd";

import type { useBookingRuleDraft } from "./useBookingRuleDraft";
import styles from "./ClinicBookingRulesFields.module.css";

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
