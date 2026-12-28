import styles from "./StudentContact.module.css";

export function NoStudentPhone({ checked, onChange, disabled }: {
  checked: boolean; onChange: (checked: boolean) => void; disabled?: boolean;
}) {
  return <div className={styles.option}>
    <label><input type="checkbox" checked={checked} disabled={disabled}
      onChange={event => onChange(event.currentTarget.checked)} />학생 휴대폰 없음</label>
    <span>{checked ? "학생에게 보낼 연락은 학부모 번호로 대신 보냅니다." : "기본 연락은 학생에게만 보냅니다."}</span>
  </div>;
}
