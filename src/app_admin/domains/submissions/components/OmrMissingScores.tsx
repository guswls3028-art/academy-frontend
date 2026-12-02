import { useEffect, useId, useRef, useState } from "react";
import { isAxiosError } from "axios";
import type { OmrBatchGradeResult } from "@/shared/api/contracts/submissions";
import { Button } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import { fetchSubmissionManualReview, saveMissingOmrScores } from "../api/adminSubmissions";
import styles from "./OmrMissingScores.module.css";

const reasons = {
  blank: "표시 없음", unread: "점수란을 읽지 못함",
  check: "마킹 확인 필요", out_of_range: "배점 초과",
};

function PaperPreview({ submissionId }: { submissionId: number }) {
  const [url, setUrl] = useState<string | null>(null);
  const [attempt, retry] = useState(0);
  const [zoom, setZoom] = useState(false);
  const region = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let alive = true;
    fetchSubmissionManualReview(submissionId).then(
      data => { if (alive) setUrl(data.scan_image_url || ""); },
      () => { if (alive) setUrl(""); },
    );
    return () => { alive = false; };
  }, [submissionId, attempt]);
  useEffect(() => {
    if (region.current) region.current.scrollLeft = zoom ? region.current.scrollWidth : 0;
  }, [zoom]);
  if (url === null) return <p role="status">답안지를 불러오는 중입니다.</p>;
  if (!url) return <div>
    <p>답안지를 불러오지 못했습니다. 종이를 보고 입력해도 됩니다.</p>
    <Button type="button" size="sm" intent="secondary" onClick={() => {
      setUrl(null);
      retry(n => n + 1);
    }}>다시 불러오기</Button>
  </div>;
  return <div className={styles.paper}>
    <div ref={region} className={styles.viewport} tabIndex={zoom ? 0 : -1} aria-label="답안지 이미지">
      <img src={url} alt="제출된 답안지" className={zoom ? styles.zoom : undefined}
        onError={() => setUrl("")} referrerPolicy="no-referrer" />
    </div>
    <Button type="button" size="sm" intent="secondary" aria-pressed={zoom}
      onClick={() => setZoom(v => !v)}>{zoom ? "전체 보기" : "점수란 확대"}</Button>
  </div>;
}

type Props = {
  examId: number;
  submissionId: number;
  result: OmrBatchGradeResult;
  onSaved: () => Promise<void>;
  onDirtyChange?: (dirty: boolean) => void;
};

export default function OmrMissingScores({ examId, submissionId, result, onSaved, onDirtyChange }: Props) {
  const id = useId();
  // Pin the visible question layout while the teacher edits. A background
  // refresh must never silently move a score to a different paper or student.
  const [initial] = useState(result);
  const [values, setValues] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState<number>();
  const [conflict, setConflict] = useState(false);
  const [saved, setSaved] = useState(false);
  const stale = conflict || initial.expected_version !== result.expected_version;
  const fields = initial.missing_scores ?? [];
  const refresh = async () => {
    setBusy(true);
    try {
      await onSaved();
    } catch {
      setError("최신 결과를 불러오지 못했습니다. 다시 조회해 주세요.");
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (busy || stale || saved || !initial.expected_version || !fields.length) return;
    const scores: Record<number, number> = {};
    for (const field of fields) {
      const text = (values[field.question_id] ?? "").trim();
      const score = Number(text);
      if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(text) || score > field.max_score) {
        setInvalid(field.question_id);
        setError(`${field.number}번에 0~${field.max_score}점을 입력하세요. 소수 둘째 자리까지 가능합니다.`);
        document.getElementById(`${id}-${field.question_id}`)?.focus();
        return;
      }
      scores[field.question_id] = score;
    }
    setBusy(true);
    setError("");
    try {
      await saveMissingOmrScores(examId, submissionId, initial.expected_version, scores);
    } catch (err) {
      if (isAxiosError(err) && err.response?.status === 409) setConflict(true);
      setError(extractApiError(err, "저장 여부를 확인하지 못했습니다. 다시 시도해 주세요."));
      setBusy(false);
      return;
    }
    setSaved(true);
    onDirtyChange?.(false);
    await refresh();
  };
  return <section className={styles.panel} aria-label="서술형 점수 확인">
    <PaperPreview key={submissionId} submissionId={submissionId} />
    <div className={styles.fields}>
      <p>빠진 점수만 입력하세요. 저장하면 총점이 확정됩니다.</p>
      {fields.map(field => (
        <label key={field.question_id} className={styles.field}>
          <span><strong>{field.number}번{field.essay_index && field.essay_index !== field.number
            ? ` (서술형 ${field.essay_index})` : ""}</strong><small>{reasons[field.reason]}</small></span>
          <input id={`${id}-${field.question_id}`} type="text" inputMode="decimal" autoComplete="off"
            aria-label={`${field.number}번 점수`} aria-invalid={invalid === field.question_id}
            aria-describedby={invalid === field.question_id ? id : undefined}
            value={values[field.question_id] ?? ""} readOnly={busy || stale || saved}
            onChange={event => {
              const next = { ...values, [field.question_id]: event.target.value };
              setValues(next);
              setInvalid(undefined);
              setError("");
              onDirtyChange?.(Object.values(next).some(Boolean));
            }} />
          <span>/ {field.max_score}점</span>
        </label>
      ))}
      {saved && <p role="status">점수를 저장했습니다.</p>}
      {(error || (stale && !saved)) && <p role="alert" id={id} className={styles.error}>
        {error || "답안지나 점수가 바뀌었습니다. 최신 결과를 확인하세요."}
      </p>}
      {stale || saved ? (
        <Button type="button" intent="secondary" disabled={busy}
          onClick={() => void refresh()}>최신 결과 보기</Button>
      ) : (
        <Button type="button" intent="primary" disabled={busy}
          onClick={() => void save()}>{busy ? "저장 중…" : "점수 저장"}</Button>
      )}
    </div>
  </section>;
}
