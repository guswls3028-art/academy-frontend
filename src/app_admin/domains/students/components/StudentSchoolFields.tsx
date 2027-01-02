import { useId, type RefObject } from "react";
import { useSchoolLevelMode, type SchoolType } from "@/shared/hooks/useSchoolLevelMode";
import { schoolLevelFromName } from "@/shared/product/students/schoolLevel";
import { Button } from "@/shared/ui/ds";
import styles from "./StudentSchoolFields.module.css";

type Values = { school: string; schoolType: SchoolType; grade: string };

interface Props {
  value: Values;
  nameInput: RefObject<HTMLInputElement | null>;
  onChange: (next: Values) => void;
  issue: string | null;
  busy: boolean;
}

export default function StudentSchoolFields({ value, onChange, issue, busy, nameInput }: Props) {
  const { school, schoolType, grade } = value;
  const slm = useSchoolLevelMode();
  const hintId = useId();
  const inferred = schoolLevelFromName(school);
  const canMatch = inferred && inferred !== schoolType && slm.schoolTypes.includes(inferred);

  function changeLevel(next: SchoolType, name = school) {
    const valid = slm.gradeRange(next).includes(Number(grade));
    onChange({ school: name, schoolType: next, grade: valid ? grade : "" });
  }

  function changeName(name: string) {
    // A leading 고 or 중 while typing 고양초 or 중앙초 must not clear an elementary grade.
    const level = name.trim().length > 1 ? schoolLevelFromName(name) : undefined;
    if (level && slm.schoolTypes.includes(level)) changeLevel(level, name);
    else onChange({ school: name, schoolType, grade });
  }

  return (
    <div className={styles.fields}>
      <label className={styles.field}>
        <span>학교급</span>
        <select
          className="ds-select"
          aria-label="학교급"
          aria-describedby={hintId}
          aria-invalid={Boolean(issue)}
          value={schoolType}
          onChange={e => {
            const next = slm.schoolTypes.find(type => type === e.target.value);
            if (next) changeLevel(next);
          }}
          disabled={busy}
        >
          {slm.schoolTypes.map(type => (
            <option key={type} value={type}>{slm.getLabel(type)}</option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        <span>학년</span>
        <select
          className="ds-select"
          aria-label="학년"
          value={grade}
          onChange={e => onChange({ school, schoolType, grade: e.target.value })}
          disabled={busy}
        >
          <option value="">선택</option>
          {slm.gradeRange(schoolType).map(g => (
            <option key={g} value={String(g)}>{g}학년</option>
          ))}
        </select>
      </label>
      <label className={styles.field}>
        <span>학교명 <span className={styles.optional}>(선택)</span></span>
        <input
          ref={nameInput}
          name="school"
          className="ds-input"
          placeholder="비워도 됩니다"
          aria-label="학교명"
          aria-describedby={hintId}
          aria-invalid={Boolean(issue)}
          value={school}
          onChange={e => changeName(e.target.value)}
          disabled={busy}
        />
      </label>
      <span id={hintId} role="status" className={issue ? styles.issue : "sr-only"}>
        {issue ?? "학교명 없이 학교급과 학년만 선택해도 됩니다."}
      </span>
      {issue && (canMatch || school) && (
        <div className={styles.actions}>
          {canMatch && <Button type="button" size="sm" intent="secondary" disabled={busy} onClick={() => {
            changeLevel(inferred);
            nameInput.current?.focus();
          }}>{slm.getLabel(inferred)}으로 맞추기</Button>}
          {school && <Button type="button" size="sm" intent="ghost" disabled={busy} onClick={() => {
            changeName("");
            nameInput.current?.focus();
          }}>학교명 지우기</Button>}
        </div>
      )}
    </div>
  );
}
