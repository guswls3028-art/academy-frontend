import { useCallback, useEffect, useRef, useState } from "react";
import { checkTeacherDraft, startTeacherDraft, type TeacherDraft } from "@/shared/api/teacherDraft";
import { readActiveAuthGenerationSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { Button } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { getSessionItem, removeSessionItem, setSessionItem } from "@/shared/utils/safeSessionStorage";
import { extractApiError } from "@/shared/utils/extractApiError";
import type { TeacherDraftProps } from "./TeacherDraftButton";
import { MultipleAnswerReview } from "./MultipleAnswerReview";
import { ProblemPhotoField, type ProblemPhoto } from "./ProblemPhotoField";
import styles from "./TeacherDraft.module.css";

const explain = {
  feedback: "채점한 시험을 바탕으로 강점과 복습 방법을 제안합니다. 공개 전 코멘트를 수정할 수 있습니다.",
  grading: "한 문항의 손글씨를 먼저 읽고 채점 기준과 대조합니다. 불확실하면 점수 제안을 보류합니다.",
  reply: "학생 질문을 바탕으로 답변을 작성합니다. 게시물의 첨부 사진은 자동으로 보내지 않습니다.",
  clinic: "한 번의 일정을 입력합니다. 등록 전 시간과 장소, 정원을 확인해 주세요.",
};
const label = { feedback: "성적 요약", reply: "학생 질문", clinic: "일정 요청", grading: "채점 기준" };
const hints = {
  clinic: "예) 다음 주 토요일 오후 2시부터 60분, 201호, 정원 8명",
  reply: "학생이 막힌 부분과 질문을 적어 주세요.",
  feedback: "문항별 정오나 점수, 보완할 유형을 적어 주세요.",
  grading: "예) 의미가 맞으면 2점, 시제와 철자가 모두 맞으면 1점을 추가합니다.",
};
const limits = { feedback: 8000, reply: 4000, grading: 1800, clinic: 500 };
type Props = TeacherDraftProps & { title: string; scope: string; onClose: () => void };

export default function TeacherDraftDialog(props: Props) {
  const { scope, task, onClose, maxScore } = props;
  const grading = task === "grading";
  const [ticket, setTicket] = useState(() => getSessionItem(scope));
  const [refresh, setRefresh] = useState(0);
  const [text, setText] = useState(props.initialText ?? "");
  const [note, setNote] = useState("");
  const [reference, setReference] = useState("");
  const [examContext, setExamContext] = useState<{ notice: string; reference: string }>();
  const [verified, setVerified] = useState(false);
  const [multiple, setMultiple] = useState(false);
  const [answer, setAnswer] = useState(props.answerKey ?? "");
  const [question, setQuestion] = useState("");
  const [photo, setPhoto] = useState<File>();
  const [problem, setProblem] = useState<ProblemPhoto>();
  const [preview, setPreview] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const [posting, setPosting] = useState(false);
  const [draft, setDraft] = useState<TeacherDraft>();
  const [score, setScore] = useState("");
  const [loading, setLoading] = useState(Boolean(props.loadText && !ticket));
  const reader = useRef(props.loadText);
  const active = useRef(true);
  const busy = useRef(false);
  const [auth] = useState(readActiveAuthGenerationSafely);
  const [tenant] = useState(getTenantCodeForApiRequest);
  const current = useCallback(() => active.current && readActiveAuthGenerationSafely() === auth
    && tenant === getTenantCodeForApiRequest(), [auth, tenant]);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  useEffect(() => {
    if (!loading || !reader.current) return;
    let ignore = false;
    reader.current().then(({ summary, reference: stored, notice }) => {
      if (ignore || !current()) return;
      setText(summary);
      setExamContext({ notice, reference: stored });
      setConsent(false);
      setVerified(false);
    })
      .catch(reason => {
        if (!ignore) setError(reason instanceof Error && !("response" in reason) ? reason.message : "성적을 불러오지 못했습니다. 다시 열거나 직접 입력해 주세요.");
      }).finally(() => { if (!ignore) setLoading(false); });
    return () => { ignore = true; };
  }, [loading, current]);
  useEffect(() => {
    if (!photo) return;
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  useEffect(() => {
    if (!ticket) return;
    const controller = new AbortController();
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    async function read(id: string) {
      try {
        const value = await checkTeacherDraft(task, id, controller.signal);
        if (controller.signal.aborted || !current()) return;
        if (value === "waiting") {
          if (Date.now() - started > 150000) setError("처리가 길어지고 있습니다. 잠시 뒤 결과를 다시 확인해 주세요.");
          else timer = setTimeout(() => void read(id), 2000);
        } else if (value === "failed" || (problem && !value.transcript?.trim())) {
          removeSessionItem(scope);
          setTicket(null);
          setConsent(false);
          if (reader.current && !text) setLoading(true);
          if (problem) setProblem({ ...problem, confirmed: false });
          setError(task === "clinic"
            ? "일정을 확인하지 못했습니다. 날짜, 시작 시각, 운영 시간, 장소를 한 건만 적어 주세요. " + hints.clinic
            : problem ? "문제 사진을 확인하지 못했습니다. 한 문항이 잘 보이도록 다시 선택하거나 사진을 삭제해 주세요."
              : "초안을 만들지 못했습니다. 입력 내용을 확인하고, 사진이 필요하면 다시 선택해 주세요.");
        } else {
          setDraft(value);
          setScore(value.score == null ? "" : String(value.score));
        }
      } catch {
        if (!controller.signal.aborted && current()) setError("초안을 확인하지 못했습니다. 다시 확인하거나 새로 작성해 주세요.");
      }
    }
    void read(ticket);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [ticket, refresh, scope, task, current, problem, text]);

  function restart() {
    removeSessionItem(scope);
    setDraft(undefined); setTicket(null); setScore(""); setError(""); setConsent(false); setVerified(false);
    if (problem) setProblem({ ...problem, confirmed: false });
    if (reader.current && !text) setLoading(true);
  }

  const validProblemNumber = task !== "feedback" || !problem || (
    /^[1-9]\d{0,3}$/.test(problem.number) && new RegExp("(?:^|\\D)" + problem.number + "\\s*번").test(text)
  );
  const ready = !props.disabled && !loading && !posting && consent && Boolean(text.trim())
    && (!problem || (problem.confirmed && validProblemNumber))
    && (!reference.trim() || verified) && text.length <= limits[task] && (!grading || (Boolean(photo) && answer.length <= 1000));

  async function request() {
    if (!ready || busy.current || !current()) return;
    busy.current = true;
    setError(""); setPosting(true);
    const data = new FormData();
    data.set("task", task);
    data.set("privacy_confirmed", "true");
    const field = { feedback: "assessment", grading: "rubric", reply: "question", clinic: "instruction" };
    data.set(field[task], text.trim());
    if (task === "feedback" || task === "reply") {
      data.set("note", note);
      if (problem) {
        data.set("image", problem.file, "problem");
        data.set("problem_photo_confirmed", "true");
        if (task === "feedback") data.set("problem_number", problem.number);
      }
      if (reference.trim() && verified) {
        data.set("reference", reference.trim());
        data.set("reference_confirmed", "true");
      }
    }
    if (grading && photo) {
      data.set("image", photo, "answer");
      data.set("max_score", String(maxScore));
      data.set("question", question);
      data.set("answer_key", answer);
    }
    try {
      const id = await startTeacherDraft(data);
      if (current()) { setSessionItem(scope, id); setTicket(id); }
    } catch (e) {
      if (current()) setError(extractApiError(e, "초안을 요청하지 못했습니다. 다시 시도해 주세요."));
    } finally {
      busy.current = false;
      if (current()) setPosting(false);
    }
  }

  const editable = task === "feedback" || task === "reply";
  const canGrade = draft?.score != null && ["high", "medium"].includes(draft.confidence ?? "")
    && Boolean(draft.transcript?.trim()) && Number.isFinite(draft.score) && draft.score >= 0 && draft.score <= (maxScore ?? 0);
  const validScore = /^\d+(\.\d{1,2})?$/.test(score) && Number(score) <= (maxScore ?? 0);
  function apply() {
    if (!draft || !current() || busy.current || props.disabled || (grading && (!canGrade || !validScore))) return;
    busy.current = true;
    try {
      props.onApply(grading ? { ...draft, score: Number(score) } : { ...draft, text: draft.text.trim() });
      removeSessionItem(scope);
      onClose();
    } catch (e) {
      busy.current = false;
      setError(e instanceof Error ? e.message : "입력 화면을 다시 확인해 주세요.");
    }
  }
  const pending = Boolean(ticket && !draft);
  if (multiple && grading && maxScore) return <MultipleAnswerReview
    {...props} maxScore={maxScore} current={current} onBack={() => setMultiple(false)} />;
  return <AdminModal open size="wide" onClose={onClose} zIndex={1320} closeDisabled={posting} noMinimize trapFocus>
    <ModalHeader title={props.title + " · Beta"} description={explain[task]} />
    <ModalBody>
      <div className={styles.main} inert={posting} aria-busy={posting}>
        {error && <p role="alert" className={styles.error}>{error}</p>}
        {pending && <div role="status" className={styles.stage}>
          {!error && <strong>초안을 만들고 있습니다…</strong>}
          <p>창을 닫아도 같은 브라우저 탭에서 이 작업을 다시 열면 결과를 확인할 수 있습니다.</p>
          {error && <Button size="sm" onClick={() => { setError(""); setRefresh(n => n + 1); }}>결과 다시 확인</Button>}
        </div>}
        {grading && preview && <div className={styles.photo}>
          <div className={styles.photoBar}>
            <strong>원본 답안</strong>
            <Button type="button" size="sm" onClick={() => setExpanded(value => !value)}>
              {expanded ? "사진 축소" : "사진 확대"}
            </Button>
          </div>
          <div className={expanded ? styles.enlarged : styles.thumbnail}
            tabIndex={expanded ? 0 : undefined} role="group" aria-label="답안 사진 미리보기">
            <img src={preview} alt="선택한 손글씨 답안" />
          </div>
        </div>}
        {grading && draft && !preview && <p>창을 닫으면 사진은 남지 않습니다. 원본을 따로 열어 판독문과 대조해 주세요.</p>}
        {editable && <ProblemPhotoField value={problem} feedback={task === "feedback"}
          validNumber={validProblemNumber} readOnly={Boolean(ticket) || loading}
          onChange={next => {
            if (!next || next.file !== problem?.file || next.number !== problem?.number) {
              setConsent(false);
              setVerified(false);
            }
            setProblem(next);
          }} />}
        {draft ? <div className={styles.review}>
          {editable && draft.transcript && <>
            <strong>사진에서 읽은 문제</strong>
            <p className={styles.transcript}>{draft.transcript}</p>
            <p>{problem ? "사진과 판독문이 일치하는지 확인해 주세요." :
              "창을 닫으면 원본 사진은 남지 않습니다. 원본과 대조하거나 ‘다시 작성’에서 사진을 다시 선택해 주세요."}</p>
          </>}
          {task === "clinic" && text.trim() && <div className={styles.evidence}>
            <strong>입력한 일정</strong><p>{text}</p>
          </div>}
          {grading && <>
            <strong>판독한 답안</strong>
            <p className={styles.transcript}>{draft.transcript || "글씨를 정확히 읽지 못했습니다."}</p>
          </>}
          {editable ? <label>검토할 초안<textarea rows={8} maxLength={2000} value={draft.text}
            onChange={event => setDraft({ ...draft, text: event.target.value })} /></label>
            : <><strong>{grading ? "판단 근거" : "제안 일정"}</strong><p>{draft.text}</p></>}
          {grading && canGrade && <>
            <label>확인한 점수 · 배점 {maxScore}점<input type="text" inputMode="decimal" value={score}
              aria-invalid={!validScore} onChange={event => setScore(event.target.value)} /></label>
            {!validScore && <p className={styles.error}>0점부터 배점까지 소수 둘째 자리 이내로 적어 주세요.</p>}
            <p>답안 원본과 대조해 주세요. 저장하면 기존 점수만 변경되고 학생 답안은 유지됩니다.</p>
          </>}
          {grading && !canGrade && <p>채점을 보류했습니다. 사진을 바꾸거나 기존 답안 화면에서 직접 채점해 주세요.</p>}
          {editable && <p>입력란에 덧붙인 뒤 직접 등록해야 공개됩니다.</p>}
          {task === "clinic" && <p>기존 날짜와 시간, 장소를 변경합니다. {draft.capacity == null && "정원을 적지 않아 기존 정원을 유지합니다. "}
            클리닉 화면에서 확인 후 등록해 주세요.</p>}
        </div> : !pending && <>
          {grading && <>
            <Button size="sm" intent="secondary" onClick={() => { setMultiple(true); setConsent(false); }}>여러 답안 · 부분점수 검토 Beta</Button>
            <label>답안 사진<input type="file" accept="image/jpeg,image/png,image/webp" aria-label="답안 사진"
              onChange={event => {
                const selected = event.target.files?.[0];
                setConsent(false);
                const valid = selected && selected.size <= 8 * 1024 * 1024 && ["image/png", "image/jpeg", "image/webp"].includes(selected.type);
                setExpanded(false);
                setPhoto(valid ? selected : undefined);
                setPreview("");
                setError(selected && !valid ? "8MB 이하의 JPG, PNG, WEBP 사진을 선택해 주세요." : "");
              }} /></label>
            <p>이름과 주변 문항을 제외한 한 칸만 올려 주세요. JPG·PNG·WEBP, 최대 8MB입니다.</p>
            <label>모범 답안 (선택)<textarea rows={2} maxLength={1000} value={answer} onChange={e => { setAnswer(e.target.value); setConsent(false); }} /></label>
            <label>문제 (선택)<textarea rows={2} maxLength={2000} value={question} onChange={e => { setQuestion(e.target.value); setConsent(false); }} /></label>
          </>}
          <label>{label[task]}{grading && " · " + maxScore + "점 만점"}
            <textarea rows={task === "feedback" ? 6 : 4} maxLength={limits[task]} value={text} disabled={loading}
              placeholder={loading ? "채점 결과를 불러오는 중…" : hints[task]} onChange={event => {
                setText(event.target.value); setConsent(false); setVerified(false);
                if (problem) setProblem({ ...problem, confirmed: false });
              }} />
          </label>
          {examContext && <p>{examContext.notice}</p>}
          {(text.length > limits[task] || answer.length > 1000) && <p className={styles.error}>입력 길이를 줄여 주세요.</p>}
          {editable && <label>선생님 메모 (선택)
            <textarea rows={2} value={note} maxLength={1500} placeholder="문제의 핵심이나 강조할 내용을 적어 주세요." onChange={e => { setNote(e.target.value); setConsent(false); }} />
          </label>}
          {editable && <>
            {examContext?.reference && !reference && <div className={styles.photoBar}>
              <p>오답·부분점수 문항에 선생님이 등록한 해설이 있습니다.</p>
              <Button type="button" size="sm" onClick={() => {
                setReference(examContext.reference); setVerified(false); setConsent(false);
              }}>등록 해설 가져오기</Button>
            </div>}
            <label>검토한 해설 근거 (선택)
              <textarea rows={3} value={reference} maxLength={1800}
                placeholder={task === "feedback" ? "예) 2번은 yesterday를 보고 과거형을 고릅니다." : "문제 조건과 확인한 풀이를 직접 적어 주세요."}
                onChange={(e) => { setReference(e.target.value); setVerified(false); setConsent(false); }} />
            </label>
            {reference.trim() && <label className={styles.consent}>
              <input type="checkbox" checked={verified} onChange={(e) => setVerified(e.target.checked)} />
              <span>문제와 해설이 일치하는지 확인했습니다.</span>
            </label>}
          </>}
          <label className={styles.consent}><input type="checkbox" checked={consent}
            onChange={event => setConsent(event.target.checked)} />
            <span>외부 AI에 보낼 내용에서 이름, 연락처 등 개인정보를 제외했습니다.</span></label>
        </>}
      </div>
    </ModalBody>
    <ModalFooter right={<>
      <Button size="sm" onClick={onClose} disabled={posting}>닫기</Button>
      {(draft || (pending && error)) && <Button size="sm" onClick={restart}>다시 작성</Button>}
      {!ticket && <Button size="sm" intent="primary" disabled={!ready} loading={posting} onClick={() => void request()}>초안 만들기</Button>}
      {draft && (!grading || canGrade) && <Button size="sm" intent="primary" disabled={props.disabled || !draft.text.trim() || (grading && !validScore)}
        onClick={apply}>{grading ? "점수 저장하기" : "입력란에 적용"}</Button>}
    </>} />
  </AdminModal>;
}
