import { useEffect, useRef, useState } from "react";
import { checkTeacherDraft, startTeacherDraft, type TeacherDraft } from "@/shared/api/teacherDraft";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { extractApiError } from "@/shared/utils/extractApiError";
import type { TeacherDraftProps } from "./TeacherDraftButton";
import styles from "./TeacherDraft.module.css";

type Props = TeacherDraftProps & {
  maxScore: number;
  current: () => boolean;
  onBack: () => void;
  onClose: () => void;
};
type Criterion = { criterion: string; maximum: string };
type Answer = { photo: File; ticket?: string; draft?: TeacherDraft; score: string; error?: string };
const emptyCriterion = () => ({ criterion: "", maximum: "" });
const acceptable = (value: string) => /^\d+(\.\d{1,2})?$/.test(value);
const cents = (value: number) => Math.round(value * 100);

function complete(draft: TeacherDraft, criteria: Criterion[], maximum: number) {
  const rows = draft.breakdown;
  if (draft.score == null || !Number.isFinite(draft.score) || !acceptable(String(draft.score))
    || draft.score > maximum || !draft.transcript?.trim() || !["high", "medium"].includes(draft.confidence ?? "")
    || !Array.isArray(rows) || rows.length !== criteria.length) return false;
  return rows.every((row, index) => row?.criterion === criteria[index].criterion.trim()
    && row.maximum === Number(criteria[index].maximum) && Number.isFinite(row.earned)
    && acceptable(String(row.earned)) && row.earned <= row.maximum
    && Number.isFinite(row.deduction) && cents(row.deduction) === cents(row.maximum) - cents(row.earned)
    && typeof row.reason === "string" && Boolean(row.reason.trim()))
    && rows.reduce((total, row) => total + cents(row.earned), 0) === cents(draft.score);
}

function Photo({ file, number }: { file: File; number: number }) {
  const [expanded, setExpanded] = useState(false);
  const [url, setUrl] = useState("");
  useEffect(() => {
    const src = URL.createObjectURL(file);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return <div className={styles.photo}>
    <div className={styles.photoBar}>
      <strong>답안 {number} 원본</strong>
      <Button size="sm" onClick={() => setExpanded(!expanded)}>{expanded ? "사진 축소" : "사진 확대"}</Button>
    </div>
    <div className={expanded ? styles.enlarged : styles.thumbnail} tabIndex={expanded ? 0 : undefined}
      role="group" aria-label={`답안 ${number} 사진 미리보기`}>
      {url && <img src={url} alt={`선택한 ${number}번째 답안`} />}
    </div>
  </div>;
}

export function MultipleAnswerReview({ answerKey, maxScore, gradingStudent, current, disabled, onBack, onClose, onApply }: Props) {
  const [answers, setAnswers] = useState<Answer[]>([]);
  const [selected, setSelected] = useState(0);
  const [criteria, setCriteria] = useState<Criterion[]>([emptyCriterion(), emptyCriterion()]);
  const [key, setKey] = useState(answerKey ?? "");
  const [question, setQuestion] = useState("");
  const [consent, setConsent] = useState(false);
  const [matched, setMatched] = useState(false);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState("");
  const locked = useRef(false);
  const row = answers[selected];
  const result = row?.draft;
  const ticket = row?.ticket;
  const waiting = Boolean(ticket && !result && !row?.error);
  const frozen = posting || answers.some((answer) => Boolean(answer.ticket));
  const total = criteria.reduce((sum, item) => sum + (acceptable(item.maximum) ? cents(Number(item.maximum)) : 0), 0);
  const valid = criteria.every((item) => item.criterion.trim() && acceptable(item.maximum) && Number(item.maximum) > 0)
    && new Set(criteria.map((item) => item.criterion.trim().toLowerCase().replace(/\s+/g, " "))).size === criteria.length
    && total === cents(maxScore) && key.length <= 1000;
  const ready = Boolean(result && complete(result, criteria, maxScore));
  const canSave = Boolean(ready && matched && acceptable(row.score) && Number(row.score) <= maxScore);

  function update(patch: Partial<Answer>) {
    setAnswers((all) => all.map((item, index) => index === selected ? { ...item, ...patch } : item));
  }

  useEffect(() => {
    if (!ticket || !waiting) return;
    const controller = new AbortController();
    const start = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    function resolve(patch: Partial<Answer>) {
      if (!controller.signal.aborted && current()) {
        setAnswers((all) => all.map((item, index) => index === selected && item.ticket === ticket ? { ...item, ...patch } : item));
      }
    }
    async function read(id: string) {
      try {
        const draft = await checkTeacherDraft("grading", id, controller.signal);
        if (controller.signal.aborted || !current()) return;
        if (draft === "waiting") {
          if (Date.now() - start > 150000) resolve({ error: "처리가 길어지고 있습니다. 같은 작업을 다시 확인해 주세요." });
          else timer = setTimeout(() => void read(id), 2000);
        } else if (draft === "failed") {
          resolve({ ticket: undefined, error: "이 답안은 검토하지 못했습니다. 사진과 기준을 확인하고 다시 시도해 주세요." });
        } else {
          resolve({ draft, score: complete(draft, criteria, maxScore) ? String(draft.score) : "" });
        }
      } catch {
        resolve({ error: "결과를 확인하지 못했습니다. 같은 작업을 다시 확인해 주세요." });
      }
    }
    void read(ticket);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [ticket, waiting, selected, current, criteria, maxScore]);

  function switchTo(index: number) {
    setSelected(index);
    setConsent(false);
    setMatched(false);
    setError("");
  }

  function choose(files: FileList | null, replace = false) {
    if (!files?.length) return;
    const list = Array.from(files);
    if (list.length > 8 || list.some((file) => !file.size || file.size > 8 * 1024 * 1024
      || !["image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      setError("8MB 이하 JPG·PNG·WEBP 사진을 1~8장 선택해 주세요. 기존 답안은 유지됩니다.");
      return;
    }
    if (replace) update({ photo: list[0], score: "", error: "", ticket: undefined, draft: undefined });
    else setAnswers(list.map((photo) => ({ photo, score: "" })));
    switchTo(replace ? selected : 0);
  }

  async function request() {
    if (!row || !consent || !valid || row.ticket || locked.current || disabled || !current()) return;
    locked.current = true;
    setPosting(true);
    setConsent(false);
    setMatched(false);
    setError("");
    const data = new FormData();
    data.set("task", "grading");
    data.set("privacy_confirmed", "true");
    data.set("rubric", "입력한 기준마다 답안의 근거와 인정한 부분점수, 감점 사유를 확인해 주세요.");
    data.set("criteria", JSON.stringify(criteria.map((part) => ({
      criterion: part.criterion.trim(), maximum: Number(part.maximum),
    }))));
    data.set("max_score", String(maxScore));
    data.set("answer_key", key);
    data.set("question", question);
    data.set("image", row.photo, "answer");
    try {
      const id = await startTeacherDraft(data);
      if (current()) update({ ticket: id, error: "", draft: undefined, score: "" });
    } catch (reason) {
      if (current()) update({ error: extractApiError(reason, "이 답안을 요청하지 못했습니다. 다시 시도해 주세요.") });
    } finally {
      locked.current = false;
      if (current()) setPosting(false);
    }
  }

  function save() {
    if (!result || !canSave || disabled || locked.current || !current()) return;
    locked.current = true;
    try {
      onApply({ ...result, score: Number(row.score) });
      onClose();
    } catch (reason) {
      locked.current = false;
      setError(reason instanceof Error ? reason.message : "현재 성적을 확인해 주세요.");
    }
  }

  return <AdminModal open size="wide" onClose={onClose} zIndex={1320} closeDisabled={posting} noMinimize trapFocus>
    <ModalHeader title="여러 답안 · 부분점수 검토 Beta" description={`같은 문항 · ${maxScore}점 만점. 사진마다 직접 확인하고 한 장씩 요청합니다.`} />
    <ModalBody>
      <div className={styles.main}>
        <p>학생 이름과 주변 문항을 잘라낸 사진을 선택하세요. 각 사진은 개별 작업으로 사용량이 집계됩니다. 창을 닫거나 점수를 저장하면 이 창의 비교 목록은 사라집니다.</p>
        {!frozen && <label>같은 문항 답안 사진 1~8장
          <input type="file" multiple accept="image/jpeg,image/png,image/webp" aria-label="여러 답안 사진"
            onChange={(event) => { choose(event.target.files); event.target.value = ""; }} />
        </label>}
        {error && <p role="alert" className={styles.error}>{error}</p>}
        <div className={styles.parts}>
          <strong>공통 채점 기준 · 합계 {total / 100} / {maxScore}점</strong>
          {criteria.map((part, i) => (
            <div key={i} className={styles.part}>
              <input aria-label={`${i + 1}번째 채점 기준`} disabled={frozen} maxLength={180} value={part.criterion}
                placeholder={i === 0 ? "예) 문장 의미가 맞음" : "예) 동사의 시제가 맞음"}
                onChange={(e) => { setCriteria(criteria.map((item, n) => n === i ? { ...item, criterion: e.target.value } : item)); setConsent(false); }} />
              <input aria-label={`${i + 1}번째 배점`} disabled={frozen} inputMode="decimal" placeholder="배점" value={part.maximum} maxLength={8}
                onChange={(e) => { setCriteria(criteria.map((item, n) => n === i ? { ...item, maximum: e.target.value } : item)); setConsent(false); }} />
              {criteria.length > 2 && !frozen && <Button size="sm" aria-label={`${i + 1}번째 기준 빼기`}
                onClick={() => { setCriteria(criteria.filter((_, n) => n !== i)); setConsent(false); }}>빼기</Button>}
            </div>
          ))}
          {!frozen && criteria.length < 8 && <Button size="sm" onClick={() => {
            setCriteria([...criteria, emptyCriterion()]); setConsent(false);
          }}>기준 추가</Button>}
          {!valid && <p>서로 다른 기준 2~8개를 적고 배점 합계를 맞춰 주세요. 각 배점은 소수 둘째 자리까지 가능합니다.</p>}
          {frozen && <p>같은 기준으로 비교합니다. 기준을 변경하려면 한 장 검토로 돌아가 새로 시작하세요.</p>}
          <details open={!frozen}>
            <summary>모범 답안과 문제 확인</summary>
            <label>모범 답안 (선택)<textarea maxLength={1000} rows={2} value={key} disabled={frozen}
              onChange={(e) => { setKey(e.target.value); setConsent(false); }} /></label>
            <label>문제 (선택)<textarea maxLength={2000} rows={2} value={question} disabled={frozen}
              onChange={(e) => { setQuestion(e.target.value); setConsent(false); }} /></label>
          </details>
        </div>
        {answers.length > 0 && <div className={styles.switcher} role="group" aria-label="답안별 검토">
          {answers.map((item, index) => (
            <Button size="sm" key={index} intent={selected === index ? "primary" : "secondary"}
              aria-pressed={selected === index} disabled={posting} onClick={() => switchTo(index)}>
              답안 {index + 1} · {item.draft ? (item.score ? `${item.score}점` : "보류") : item.error ? "재확인" : item.ticket ? "검토 중" : "요청 전"}
            </Button>
          ))}
        </div>}
        {row && <>
          <Photo key={selected} file={row.photo} number={selected + 1} />
          {row.error && <p role="alert" className={styles.error}>{row.error}</p>}
          {waiting && <p role="status">답안 {selected + 1}의 글씨를 읽고 채점 기준을 확인하고 있습니다.</p>}
          {row.error && ticket && <>
            <Button size="sm" onClick={() => update({ error: "" })}>같은 작업 다시 확인</Button>
            <details>
              <summary>결과를 계속 확인할 수 없나요?</summary>
              <p>기존 작업의 사용량은 집계될 수 있습니다. 새로 요청하기 전에 다시 확인해 주세요.</p>
              <Button size="sm" onClick={() => {
                update({ ticket: undefined, error: "" }); switchTo(selected);
              }}>이 답안만 새로 작성</Button>
            </details>
          </>}
          {result && <div className={styles.review}>
            <strong>답안 {selected + 1} 판독문</strong>
            <p className={styles.transcript}>{result.transcript || "글씨를 정확히 읽지 못했습니다."}</p>
            {ready ? <>
              {result.breakdown?.map((part) => (
                <div className={styles.evidence} key={part.criterion}>
                  <strong>{part.criterion} · {part.earned}/{part.maximum}점{part.deduction > 0 && ` · ${part.deduction}점 감점`}</strong>
                  <p>{part.reason}</p>
                </div>
              ))}
              <label>답안 {selected + 1} 확인 점수<input inputMode="decimal" value={row.score}
                onChange={(event) => { update({ score: event.target.value }); setMatched(false); }} /></label>
              {(!acceptable(row.score) || Number(row.score) > maxScore) && (
                <p className={styles.error}>0점부터 배점까지 소수 둘째 자리 이내로 적어 주세요.</p>
              )}
              <label className={styles.consent}>
                <input type="checkbox" checked={matched} onChange={(e) => setMatched(e.target.checked)} />
                <span>답안 {selected + 1}의 원본과 근거를 대조했고, {gradingStudent ? `${gradingStudent} 학생` : "현재 학생"}의 답안임을 확인했습니다. 현재 학생의 이 문항 점수만 바뀝니다.</span>
              </label>
            </> : <p>판독이나 기준별 근거가 불확실해 점수 제안을 보류했습니다. 원본을 확인하고 이 답안만 다시 검토할 수 있습니다.</p>}
            <Button size="sm" onClick={() => {
              update({ draft: undefined, ticket: undefined, score: "", error: "" }); switchTo(selected);
            }}>이 답안 다시 검토</Button>
          </div>}
          {!ticket && <>
            <label>현재 사진만 교체<input type="file" disabled={posting} accept="image/jpeg,image/png,image/webp"
              onChange={(event) => { choose(event.target.files, true); event.target.value = ""; }} /></label>
            <label className={styles.consent}>
              <input type="checkbox" checked={consent} disabled={posting} onChange={(e) => setConsent(e.target.checked)} />
              <span>답안 {selected + 1} 사진과 기준·모범 답안에서 개인정보를 제외했고 외부 AI로 이 한 장을 보내겠습니다.</span>
            </label>
          </>}
        </>}
      </div>
    </ModalBody>
    <ModalFooter right={<>
      <Button size="sm" disabled={posting} onClick={onBack}>한 장 검토</Button>
      <Button size="sm" disabled={posting} onClick={onClose}>닫기</Button>
      {row && !ticket && <Button size="sm" intent="primary" disabled={!consent || !valid || posting || disabled}
        onClick={() => void request()}>{posting ? "요청 중…" : `답안 ${selected + 1} 검토`}</Button>}
      {ready && <Button size="sm" intent="primary" disabled={disabled || !canSave} onClick={save}>확인한 점수만 저장</Button>}
    </>} />
  </AdminModal>;
}
