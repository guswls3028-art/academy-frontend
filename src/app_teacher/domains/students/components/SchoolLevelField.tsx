import type { StudentSchoolType } from "@/shared/api/contracts/students";
import styles from "./SchoolLevelField.module.css";

export function SchoolLevelField({ value, onChange }: {
  value: StudentSchoolType; onChange: (value: StudentSchoolType) => void;
}) {
  return <label className={styles.field}>
    학교급
    <select value={value} onChange={event => onChange(event.currentTarget.value as StudentSchoolType)}>
      <option value="ELEMENTARY">초등학교</option>
      <option value="MIDDLE">중학교</option>
      <option value="HIGH">고등학교</option>
    </select>
  </label>;
}
