import type { StudentSchoolType } from "@/shared/api/contracts/students";
import styles from "./SchoolLevelField.module.css";

export function SchoolLevelField({ value, onChange, allowed }: {
  allowed: readonly StudentSchoolType[];
  value: StudentSchoolType; onChange: (value: StudentSchoolType) => void;
}) {
  return <label className={styles.field}>
    학교급
    <select value={value} onChange={event => onChange(event.currentTarget.value as StudentSchoolType)}>
      {!allowed.includes(value) && <option value={value} disabled>학교급 다시 선택</option>}
      {allowed.map(level => <option key={level} value={level}>
        {level === "ELEMENTARY" ? "초등학교" : level === "MIDDLE" ? "중학교" : "고등학교"}
      </option>)}
    </select>
  </label>;
}
