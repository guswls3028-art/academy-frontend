import { useEffect, useId, useState } from "react";
import { Button } from "@/shared/ui/ds";
import styles from "./TeacherDraft.module.css";

export type ProblemPhoto = { file: File; number: string; confirmed: boolean };

type Props = {
  value?: ProblemPhoto;
  feedback: boolean;
  validNumber: boolean;
  readOnly: boolean;
  onChange: (next?: ProblemPhoto) => void;
};

export function ProblemPhotoField({ value, feedback, validNumber, readOnly, onChange }: Props) {
  const helpId = useId();
  const numberHelpId = useId();
  const [error, setError] = useState("");
  const [preview, setPreview] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const file = value?.file;

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  if (!value) return readOnly ? null : (
    <details className={styles.parts}>
      <summary>문제 사진 추가 (선택)</summary>
      <p id={helpId}>이름과 다른 문항을 잘라 낸 문제 한 장만 선택해 주세요. JPG·PNG·WEBP, 최대 8MB입니다.</p>
      <label>문제 사진
        <input type="file" accept="image/jpeg,image/png,image/webp" aria-describedby={helpId}
          onChange={event => {
            const selected = event.target.files?.[0];
            event.target.value = "";
            if (!selected) return;
            setLoaded(false);
            setPreview("");
            setExpanded(false);
            if (!selected.size || selected.size > 8 * 1024 * 1024 ||
                !["image/jpeg", "image/png", "image/webp"].includes(selected.type)) {
              setError("사진을 첨부하지 못했습니다. 8MB 이하의 JPG, PNG, WEBP 사진을 선택해 주세요.");
              onChange();
              return;
            }
            setError("");
            onChange({ file: selected, number: "", confirmed: false });
          }} />
      </label>
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </details>
  );

  return <section aria-label="선택한 문제 사진" className={styles.stage}>
    <div className={styles.photo}>
      <div className={styles.switcher}>
        <strong>문제 사진{readOnly && feedback && " · " + value.number + "번"}</strong>
        <Button type="button" size="sm" aria-pressed={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "사진 축소" : "사진 확대"}
        </Button>
        {!readOnly && <Button type="button" size="sm" onClick={() => { setError(""); onChange(); }}>사진 삭제</Button>}
      </div>
      {preview && <div className={expanded ? styles.enlarged : styles.thumbnail}
        role="group" tabIndex={expanded ? 0 : undefined} aria-label="문제 사진 미리보기">
        <img src={preview} alt="직접 선택한 문제" onLoad={() => setLoaded(true)}
          onError={() => { setLoaded(false); setError("사진을 열 수 없습니다. 삭제한 뒤 다른 사진을 선택해 주세요."); }} />
      </div>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
    </div>
    {!readOnly && <>
      {feedback && <>
        <label>문항 번호
          <input type="text" inputMode="numeric" value={value.number} required aria-describedby={numberHelpId}
            aria-invalid={Boolean(value.number) && !validNumber}
            onChange={event => onChange({ ...value, number: event.target.value, confirmed: false })} />
        </label>
        <p id={numberHelpId} className={value.number && !validNumber ? styles.error : undefined}>
          성적 요약에 표시된 문항 번호를 1부터 9999까지 숫자로 적어 주세요.
        </p>
      </>}
      <label className={styles.consent}>
        <input type="checkbox" checked={value.confirmed} disabled={!loaded || !validNumber}
          onChange={event => onChange({ ...value, confirmed: event.target.checked })} />
        <span>{feedback ? "입력한 번호의 문제" : "질문에 해당하는 문제"} 한 문항만 담겼으며, 이 사진을 외부 AI에 보내는 데 동의합니다.</span>
      </label>
    </>}
  </section>;
}
