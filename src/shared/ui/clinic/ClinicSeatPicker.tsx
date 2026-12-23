import { selectedSeat, type BookingRules } from "@/shared/clinic/bookingRules";

import styles from "./ClinicSeatPicker.module.css";

type Props = {
  label: string;
  rules: BookingRules;
  value?: number;
  disabled?: boolean;
  onChange: (id: number) => void;
};

export function ClinicSeatPicker({ label, rules, value, disabled, onChange }: Props) {
  const choices = rules.lecture_availability ?? [];
  const caption = (row: typeof choices[number]) =>
    `${row.lecture_title} · ${row.remaining_capacity ? "잔여 " + row.remaining_capacity + "명" : "마감"}`;
  if (!choices.length) return <p role="status">{label} · 배정 가능한 수강이 없습니다. 다른 회차를 선택해 주세요.</p>;
  const selected = selectedSeat(rules, value);
  return (
    <label className={styles.choice}>
      <span>{label} · 예약 강의</span>
      {choices.length === 1 && selected ? <strong>{caption(selected)}</strong> : (
        <select value={selected?.enrollment_id ?? ""} disabled={disabled}
          onChange={(event) => onChange(Number(event.target.value))}>
          <option value="">자리를 사용할 강의를 선택해 주세요</option>
          {choices.map((row) => (
            <option key={row.lecture_id} value={row.enrollment_id ?? ""} disabled={!row.enrollment_id || row.remaining_capacity <= 0}>
              {caption(row)}
            </option>
          ))}
        </select>
      )}
      {!selected && choices.every((row) => !row.remaining_capacity) && (
        <span role="status">신청 가능한 강의가 마감되었습니다. 다른 회차를 선택해 주세요.</span>
      )}
    </label>
  );
}
