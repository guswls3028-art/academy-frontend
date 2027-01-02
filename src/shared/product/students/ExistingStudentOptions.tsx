import { useId } from "react";
import type { ExistingStudentMode } from "@/shared/api/contracts/students";
import styles from "./ExistingStudentOptions.module.css";

type Props = {
  value: ExistingStudentMode;
  onChange: (mode: ExistingStudentMode) => void;
  disabled: boolean;
};

export function ExistingStudentOptions({ value, onChange, disabled }: Props) {
  const id = useId();
  return (
    <fieldset className={styles.options} disabled={disabled} aria-describedby={id}>
      <legend>기존 학생 정보</legend>
      <div className={styles.choices}>
        {(["keep", "update"] as const).map(mode => (
          <label key={mode}>
            <input type="radio" name={id} value={mode} checked={value === mode} onChange={() => onChange(mode)} />
            {mode === "keep" ? "유지" : "갱신"}
          </label>
        ))}
      </div>
      <div id={id} aria-live="polite">
        <p key={value}>
          {value === "update"
            ? "학교·학년·반·성별·계열·메모·맞춤 정보 중 엑셀에 입력한 값만 덮어씁니다. 빈칸과 이름·연락처·로그인 정보는 그대로 둡니다."
            : "이미 등록된 학생은 기존 정보를 그대로 둡니다."}
        </p>
      </div>
    </fieldset>
  );
}
