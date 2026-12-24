import StudentPushSchedule from "@/shared/ui/submissions/StudentPushSchedule";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import { BookOpen, ChartColumn, ChevronDown, Download, Link2, ListChecks, Plus, RefreshCw, Search } from "lucide-react";
import { ChoiceStatistics, ResponseSummary, SurveyList } from "./SurveyOverview";
import ui from "./SurveyWorkspace.module.css";
import { surveyQueryKeys } from "@/shared/api/surveyQueryKeys";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { Link, useLocation, useMatch, useNavigate, useParams } from "react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouteLeaveGuard } from "@/shared/hooks/useRouteLeaveGuard";
import { useConfirm } from "@/shared/ui/confirm";
import { Badge, Button, ICON } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import { createSurveyRequestKey, downloadSurveyCsv, surveysApi, surveyError, SURVEY_KIND_LABEL, SURVEY_STATUS_LABEL, type Survey, type SurveyDraft, type SurveyKind, type SurveyQuestion, type SurveyQuestionType, type SurveyScoreDefaults } from "@/shared/api/surveys";
import SurveyResponseContent from "@/shared/ui/surveys/SurveyResponseContent";
import { surveyDate } from "@/shared/api/surveys";
import SurveyAttachmentDownloads from "./SurveyAttachmentDownloads";
import styles from "@/shared/ui/surveys/Surveys.module.css";

const ROOT = "/workspace/students/surveys";
const questionTypes: Record<SurveyQuestionType, string> = { text: "짧은 글", textarea: "긴 글", number: "숫자", date: "날짜", single_choice: "하나 선택", multiple_choice: "여러 개 선택" };
const newQuestion = (): SurveyQuestion => ({ id: `q_${createSurveyRequestKey().replace(/-/g, "")}`, label: "", type: "text", required: true, options: [] });
const blankDraft = (): SurveyDraft => ({ title: "", description: "", kind: "general", questions: [newQuestion()], audience: { mode: "all", student_ids: [] }, score_defaults: {}, allow_attachments: false, opens_at: null, closes_at: null, response_limit: null });
const dateInput = (value: string | null) => value ? new Date(new Date(value).getTime() - new Date(value).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : "";

function ErrorBox({ error, retry }: { error: unknown; retry?: () => void }) {
  return <div role="alert" className={styles.error}>{surveyError(error)}{retry && <button type="button" className={styles.button} onClick={retry}>다시 시도</button>}</div>;
}
function Pager({ offset, count, change, size = 30 }: { offset: number; count: number; change: (next: number) => void; size?: number }) {
  if (count <= size) return null;
  return <div className={styles.pagination}><button type="button" className={styles.button} disabled={offset === 0} onClick={() => change(Math.max(0, offset - size))}>이전</button><span>{offset + 1}–{Math.min(offset + size, count)} / {count}</span><button type="button" className={styles.button} disabled={offset + size >= count} onClick={() => change(offset + size)}>다음</button></div>;
}
function useSearch(value: string) { const [search, setSearch] = useState(value); useEffect(() => { const timer = setTimeout(() => setSearch(value), 300); return () => clearTimeout(timer); }, [value]); return search; }

export default function SurveysPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const directCreate = useMatch(`${ROOT}/new`);
  const creating = Boolean(directCreate || location.state?.createSurvey);
  const trigger = useRef<HTMLButtonElement>(null);
  // The admin outlet is keyed by pathname. Keep this list mounted until a survey is saved.
  const openCreate = (event: MouseEvent<HTMLButtonElement>) => {
    trigger.current = event.currentTarget;
    const { pathname, search, hash } = location;
    navigate({ pathname, search, hash }, { state: { ...location.state, createSurvey: true } });
  };
  const closeCreate = () => directCreate ? navigate(ROOT, { replace: true }) : navigate(-1);
  useEffect(() => {
    if (!creating && trigger.current) {
      trigger.current.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [creating]);
  const [status, setStatus] = useState(""); const [offset, setOffset] = useState(0); const [text, setText] = useState("");
  const search = useSearch(text);
  const query = useQuery({ queryKey: surveyQueryKeys.list(status, search, offset), queryFn: () => surveysApi.list({ status, search, offset }), staleTime: 0 });
  return <main className={`${styles.page} ${ui.workspace}`}>
    <header className={ui.header}>
      <h1>설문과 성적 취합</h1>
      <div className={styles.actions}>
        <Link className={styles.linkButton} to={`${ROOT}/collection`}><ChartColumn size={ICON.sm} aria-hidden />성적표 취합</Link>
        <Button type="button" intent="primary" aria-haspopup="dialog" onClick={openCreate}
          leftIcon={<Plus size={ICON.sm} aria-hidden />}>설문 만들기</Button>
      </div>
    </header>
    <div className={ui.filters}>
      <div className={styles.tabs} aria-label="설문 상태">
        {[["", "전체"], ["open", "응답 중"], ["draft", "작성 중"], ["closed", "마감"]].map(([value, label]) => (
          <button type="button" key={value} aria-pressed={status === value}
            onClick={() => { setStatus(value); setOffset(0); }}>{label}</button>
        ))}
      </div>
      <label className={ui.search}><Search size={ICON.sm} aria-hidden />
        <input type="search" aria-label="설문 제목 검색" placeholder="설문 제목 검색" maxLength={100}
          value={text} onChange={event => { setText(event.target.value); setOffset(0); }} />
      </label>
    </div>
    {query.isPending ? <p role="status">설문을 불러오는 중…</p> :
      query.isError ? <ErrorBox error={query.error} retry={() => { void query.refetch(); }} /> :
      query.data.results.length ? <SurveyList surveys={query.data.results} /> :
      <div className={styles.empty}>
        <h2>{search || status ? "조건에 맞는 설문이 없습니다" : "첫 설문을 만들어 보세요"}</h2>
        {search || status
          ? <Button intent="secondary" onClick={() => { setText(""); setStatus(""); setOffset(0); }}>전체 설문 보기</Button>
          : <p className={styles.muted}>설문 만들기에서 보강 시간이나 시험 범위를 물어보세요. 시험별 성적 요청은 성적표 취합에서 보낼 수 있습니다.</p>}
      </div>}
    {query.data && <Pager offset={offset} count={query.data.count} change={setOffset} />}
    {creating && <SurveyEditor onClose={closeCreate} />}
  </main>;
}

export function SurveyEditorPage() {
  const { surveyId } = useParams(); const id = Number(surveyId);
  const query = useQuery({ queryKey: surveyQueryKeys.detail(id), queryFn: () => surveysApi.get(id), enabled: id > 0, staleTime: 0, refetchOnWindowFocus: false });
  if (query.isPending || (query.isFetching && !query.isFetchedAfterMount)) return <main className={styles.page} role="status">설문을 불러오는 중…</main>;
  if (query.isError) return <main className={styles.page}><ErrorBox error={query.error} retry={() => { void query.refetch(); }} /></main>;
  return <SurveyEditor key={id} initial={query.data} />;
}

const surveyTypes = [
  { kind: "general", icon: ListChecks, hint: "일정·의견 조사", example: "보강 가능 시간" },
  { kind: "school_score", icon: ChartColumn, hint: "성적표와 점수", example: "성적표 수집" },
  { kind: "memo", icon: BookOpen, hint: "학생별 기록", example: "시험 범위·날짜" },
] as const;

function hasBlankQuestion(questions: SurveyQuestion[]) {
  if (!questions.length) return true;
  const [first] = questions;
  return questions.length === 1 && !first.label && first.type === "text" && first.required && !first.options.length;
}

function exampleQuestions(kind: SurveyKind): SurveyQuestion[] {
  if (kind === "school_score") return [];
  if (kind === "memo") return [
    { ...newQuestion(), label: "시험 범위를 알려주세요.", type: "textarea" },
    { ...newQuestion(), label: "시험 날짜는 언제인가요?", type: "date" },
  ];
  return [{
    ...newQuestion(), label: "보강 가능한 시간을 모두 골라 주세요.", type: "multiple_choice",
    options: ["수요일 오후 5시", "목요일 오후 5시", "토요일 오전 10시"],
  }];
}

type SurveyEditorProps = { initial: Survey; onClose?: never } | { initial?: never; onClose: () => void };

function SurveyEditor({ initial, onClose }: SurveyEditorProps) {
  const navigate = useNavigate(); const qc = useQueryClient();
  const [creationKey] = useState(createSurveyRequestKey);
  const formId = useId();
  const titleInput = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();
  const leaveApproved = useRef(false);
  const closing = useRef(false);
  const [draft, setDraft] = useState<SurveyDraft>(() => initial ?? blankDraft()); const [version, setVersion] = useState(initial?.version ?? 0);
  const [dirty, setDirty] = useState(false); const [selection, setSelection] = useState<Record<number, string>>(() => Object.fromEntries((initial?.selected_students ?? []).map((student) => [student.id, student.name]))); const [studentText, setStudentText] = useState("");
  const search = useSearch(studentText); const [localError, setLocalError] = useState("");
  const frozen = Boolean(initial?.published_at);
  const studentQuery = useQuery({ queryKey: surveyQueryKeys.students(search), queryFn: () => surveysApi.students(search), enabled: draft.audience.mode === "selected" && !frozen });
  useEffect(() => { const warn = (event: BeforeUnloadEvent) => { if (dirty) { event.preventDefault(); event.returnValue = ""; } }; window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);
  const change = <K extends keyof SurveyDraft>(key: K, value: SurveyDraft[K]) => { setDraft((current) => ({ ...current, [key]: value })); setDirty(true); };
  const editQuestion = (id: string, updates: Partial<SurveyQuestion>) => change("questions", draft.questions.map((question) => question.id === id ? { ...question, ...updates } : question));
  const save = useMutation({
    mutationFn: () => initial ? surveysApi.update(initial.id, draft, version) : surveysApi.create({
      ...draft,
      allow_attachments: draft.kind === "school_score" || draft.allow_attachments,
      score_defaults: draft.kind === "school_score" ? draft.score_defaults : {},
    }, creationKey),
    onSuccess: (survey) => {
      leaveApproved.current = true;
      setDirty(false);
      void qc.invalidateQueries({ queryKey: surveyQueryKeys.root });
      navigate(`${ROOT}/${survey.id}`, { replace: true });
    },
  });
  // Even a same-path Back leaves the creator. Only explicit discard or a successful save can skip the prompt.
  const canLeave = useCallback(() => leaveApproved.current, []);
  const approveNavigation = useCallback(() => !closing.current && !save.isPending
    && window.confirm("저장하지 않은 설문 내용을 버리고 이동할까요?"), [save.isPending]);
  useRouteLeaveGuard(!initial && (dirty || save.isPending), canLeave, approveNavigation);
  const close = async () => {
    if (!onClose || closing.current || save.isPending) return;
    closing.current = true;
    if (dirty && !await confirm({
      title: "설문 작성을 그만둘까요?",
      message: "저장하지 않은 설문 내용이 사라집니다.",
      cancelText: "계속 작성", confirmText: "버리고 닫기", danger: true,
    })) {
      closing.current = false;
      return;
    }
    leaveApproved.current = true;
    onClose();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (closing.current || save.isPending) return;
    setLocalError("");
    if (!draft.questions.length && draft.kind !== "school_score") {
      setLocalError("질문을 한 개 이상 추가해 주세요.");
      return;
    }
    save.mutate();
  };
  const restore = async () => { if (!initial || !window.confirm("입력 중인 변경을 버리고 저장된 최신 설문을 불러올까요?")) return; try { const latest = await surveysApi.get(initial.id); setDraft(latest); setVersion(latest.version); setSelection(Object.fromEntries((latest.selected_students ?? []).map((student) => [student.id, student.name]))); setDirty(false); save.reset(); } catch (error) { setLocalError(surveyError(error)); } };
  const setDefault = <K extends keyof SurveyScoreDefaults>(key: K, value: SurveyScoreDefaults[K]) => {
    const defaults = { ...draft.score_defaults };
    if (key === "source") {
      delete defaults.semester; delete defaults.exam_round; delete defaults.exam_name; delete defaults.exam_month;
    }
    if (value === undefined || value === "") delete defaults[key]; else defaults[key] = value;
    change("score_defaults", defaults);
  };
  const canUseExample = !initial && !draft.title && !draft.description
    && !Object.keys(draft.score_defaults).length && hasBlankQuestion(draft.questions);
  const selectKind = (kind: SurveyKind) => {
    change("kind", kind);
    if (kind === "school_score") {
      if (initial) change("allow_attachments", true);
      if (initial || hasBlankQuestion(draft.questions)) change("questions", []);
    } else if (!draft.questions.length) change("questions", [newQuestion()]);
  };
  const fields = <>
      <section className={styles.section}>
        <div className={styles.kindHeading}>
          <h2>무엇을 모을까요?</h2>
          {canUseExample && <div role="group" aria-label="예시로 시작" className={styles.examples}>
            <span>예시<span>로 시작</span></span>
            {surveyTypes.map(({ kind, example }) => (
              <button key={kind} type="button" onClick={() => {
                change("kind", kind);
                change("title", example);
                change("questions", exampleQuestions(kind));
                titleInput.current?.focus();
              }}>{example}</button>
            ))}
          </div>}
        </div>
        <div className={styles.choices} role="radiogroup" aria-label="설문 유형">
          {surveyTypes.map(({ kind, icon: Icon, hint }) => (
            <label key={kind} className={styles.check} data-kind={kind}>
              <input type="radio" name="survey-kind" aria-label={SURVEY_KIND_LABEL[kind]}
                aria-describedby={initial ? undefined : `${formId}-${kind}`}
                checked={draft.kind === kind} disabled={frozen} onChange={() => selectKind(kind)} />
              {initial ? SURVEY_KIND_LABEL[kind] : <>
                <span className={styles.kindIcon}><Icon size={ICON.md} aria-hidden /></span>
                <span>{SURVEY_KIND_LABEL[kind]}<small id={`${formId}-${kind}`}>{hint}</small></span>
              </>}
            </label>
          ))}
        </div>
        {draft.kind === "memo" && <p className={styles.notice}>응답은 학생 상세의 ‘설문으로 받은 정보’에 자동으로 모입니다. 선생님이 작성한 공통 메모는 유지됩니다.</p>}
        <label className={styles.field}>설문 제목<input ref={titleInput} autoFocus required maxLength={120} value={draft.title} onChange={(event) => change("title", event.target.value)} placeholder="예: 2학기 중간고사 성적 취합" /></label>
        <label className={styles.field}>학생에게 안내할 내용<textarea rows={initial ? 3 : 2} maxLength={5000} value={draft.description} onChange={(event) => change("description", event.target.value)} placeholder="무엇을 준비하고 언제까지 응답하면 되는지 알려주세요." /></label>
      </section>
      <section className={styles.section}><h2>응답 대상</h2><label className={styles.field}>대상 선택<select value={draft.audience.mode} disabled={frozen} onChange={(event) => change("audience", { mode: event.target.value as SurveyDraft["audience"]["mode"], student_ids: [], lecture_id: null })}><option value="all">등록된 모든 학생</option><option value="selected">학생 직접 선택</option></select></label>
        {frozen && <p className={styles.muted}>응답을 시작할 때 지정한 대상이 유지됩니다. 다른 대상에게는 새 설문을 만들어 주세요.</p>}
        {draft.audience.mode === "selected" && <><div className={styles.chips}>{draft.audience.student_ids.map((id) => <span className={styles.chip} key={id}>{selection[id] || studentQuery.data?.find((student) => student.id === id)?.name || "선택한 학생"}{!frozen && <button type="button" aria-label={`${selection[id] || "학생"} 대상에서 제외`} onClick={() => change("audience", { ...draft.audience, student_ids: draft.audience.student_ids.filter((value) => value !== id) })}>×</button>}</span>)}</div><p className={styles.muted}>{draft.audience.student_ids.length}명 선택</p>{!frozen && <><input aria-label="대상 학생 검색" data-modal-local-enter="" onKeyDown={(event) => { if (!initial && event.key === "Enter") event.preventDefault(); }} className={styles.search} placeholder="이름으로 학생 검색" value={studentText} onChange={(event) => setStudentText(event.target.value)} />{studentQuery.isPending ? <p role="status">학생을 불러오는 중…</p> : studentQuery.isError ? <ErrorBox error={studentQuery.error} retry={() => { void studentQuery.refetch(); }} /> : <div className={styles.studentChoices}>{!studentQuery.data?.length && <p className={styles.muted}>해당 학생이 없습니다.</p>}{studentQuery.data?.map((student) => <label className={styles.check} key={student.id}><input type="checkbox" checked={draft.audience.student_ids.includes(student.id)} onChange={(event) => { setSelection((value) => ({ ...value, [student.id]: student.name })); change("audience", { ...draft.audience, student_ids: event.target.checked ? [...draft.audience.student_ids, student.id] : draft.audience.student_ids.filter((id) => id !== student.id) }); }} />{student.name} <small className={styles.muted}>{student.school}</small></label>)}</div>}</>}</>}
      </section>
      {draft.kind === "school_score" && <section className={styles.section}><h2>취합할 시험</h2><p className={styles.muted}>학생은 성적표 원본과 과목별 점수를 함께 제출합니다. 교직원 확인 후 누적 성적에 반영됩니다.</p><div className={styles.columns}>
        <label className={styles.field}>시험 종류<select disabled={frozen} value={draft.score_defaults.source ?? ""} onChange={(event) => setDefault("source", event.target.value as SurveyScoreDefaults["source"] || undefined)}><option value="">학생이 선택</option><option value="school_exam">학교 내신</option><option value="national_mock">전국연합학력평가</option><option value="kice_mock">평가원 모의평가</option></select></label>
        <label className={styles.field}>학년도<input type="number" min={2000} max={2200} disabled={frozen} placeholder="학생이 선택" value={draft.score_defaults.academic_year ?? ""} onChange={(event) => setDefault("academic_year", event.target.value ? Number(event.target.value) : undefined)} /></label>
        {draft.score_defaults.source === "school_exam" && <><label className={styles.field}>학기<select disabled={frozen} value={draft.score_defaults.semester ?? ""} onChange={(event) => setDefault("semester", event.target.value ? Number(event.target.value) as 1 | 2 : undefined)}><option value="">학생이 선택</option><option value="1">1학기</option><option value="2">2학기</option></select></label><label className={styles.field}>시험 시기<select disabled={frozen} value={draft.score_defaults.exam_round ?? ""} onChange={(event) => setDefault("exam_round", event.target.value as SurveyScoreDefaults["exam_round"] || undefined)}><option value="">학생이 선택</option><option value="first">중간고사</option><option value="second">기말고사</option><option value="performance">수행평가</option><option value="other">기타 학교 평가</option></select></label></>}
        {draft.score_defaults.source && draft.score_defaults.source !== "school_exam" && <label className={styles.field}>시행 월<input type="number" min={1} max={12} disabled={frozen} value={draft.score_defaults.exam_month ?? ""} onChange={(event) => setDefault("exam_month", event.target.value ? Number(event.target.value) : undefined)} placeholder="학생이 선택" /></label>}
        <label className={styles.field}>과목<input disabled={frozen} maxLength={50} value={draft.score_defaults.subject ?? ""} onChange={(event) => setDefault("subject", event.target.value || undefined)} placeholder="비워 두면 여러 과목을 받습니다" /></label>
      </div></section>}
      <section className={styles.section}><h2>{draft.kind === "school_score" ? "추가 질문" : "질문"}</h2>{frozen && <p className={styles.muted}>이미 배포한 질문은 응답의 의미를 보존하기 위해 유지됩니다.</p>}
        {draft.questions.map((question, index) => <div key={question.id} className={styles.questionEditor}><div className={styles.questionHead}><span>질문 {index + 1}</span>{!frozen && <button className={styles.button} type="button" onClick={() => change("questions", draft.questions.filter((item) => item.id !== question.id))}>질문 삭제</button>}</div><label className={styles.field}>질문 제목<input required maxLength={300} disabled={frozen} value={question.label} onChange={(event) => editQuestion(question.id, { label: event.target.value })} placeholder="예: 이번 시험의 범위를 알려주세요" /></label><div className={styles.columns}><label className={styles.field}>응답 방식<select disabled={frozen} value={question.type} onChange={(event) => editQuestion(question.id, { type: event.target.value as SurveyQuestionType, options: event.target.value.includes("choice") ? ["", ""] : [] })}>{Object.entries(questionTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label className={styles.check}><input type="checkbox" disabled={frozen} checked={question.required} onChange={(event) => editQuestion(question.id, { required: event.target.checked })} />필수 응답</label></div>{question.type.includes("choice") && <label className={styles.field}>선택지<textarea required disabled={frozen} rows={Math.min(7, question.options.length + 1)} value={question.options.join("\n")} onChange={(event) => editQuestion(question.id, { options: event.target.value.split("\n") })} placeholder={"수요일 오후 5시\n목요일 오후 5시"} /><small className={styles.muted}>한 줄에 하나씩, 2~30개를 적어주세요.</small></label>}</div>)}
        {!frozen && draft.questions.length < 30 && <button className={styles.button} type="button" onClick={() => change("questions", [...draft.questions, newQuestion()])}>질문 추가</button>}
      </section>
      <details className={styles.advanced}><summary data-modal-local-enter="">응답 기간·정원·첨부 설정</summary><div className={styles.columns}><label className={styles.field}>응답 시작<input type="datetime-local" data-modal-local-enter="" onKeyDown={event => { if (!initial && event.key === "Enter") event.preventDefault(); }} value={dateInput(draft.opens_at)} onChange={(event) => change("opens_at", event.target.value ? new Date(event.target.value).toISOString() : null)} /></label><label className={styles.field}>응답 마감<input type="datetime-local" data-modal-local-enter="" onKeyDown={event => { if (!initial && event.key === "Enter") event.preventDefault(); }} value={dateInput(draft.closes_at)} onChange={(event) => change("closes_at", event.target.value ? new Date(event.target.value).toISOString() : null)} /></label></div><label className={styles.field}>최대 응답 인원<input type="number" min={1} max={10000} value={draft.response_limit ?? ""} onChange={(event) => change("response_limit", event.target.value ? Number(event.target.value) : null)} placeholder="제한 없음" /><small className={styles.muted}>보강처럼 정원이 있는 신청에 사용하세요. 이미 응답한 학생은 정원이 차도 기간 내 수정할 수 있습니다.</small></label><label className={styles.check}><input type="checkbox" checked={draft.allow_attachments || draft.kind === "school_score"} disabled={frozen || draft.kind === "school_score"} onChange={(event) => change("allow_attachments", event.target.checked)} />사진·PDF 첨부 받기</label></details>
  </>;
  const error = localError || (save.isError ? surveyError(save.error) : "");
  if (!initial) return (
    <AdminModal open size="xwide" noMinimize trapFocus closeDisabled={save.isPending} onClose={() => { void close(); }}>
      <ModalHeader title="설문 만들기" description="저장 후 대상과 질문을 확인하고 응답을 시작할 수 있습니다."
        titleAction={<FeatureHelp tone="admin" topic="surveys" title="설문 만들기 안내" ariaLabel="설문 만들기 도움말" />} />
      <ModalBody>
        <form id={formId} onSubmit={submit} className={styles.createForm} aria-busy={save.isPending}>
          <fieldset disabled={save.isPending}>{fields}</fieldset>
        </form>
      </ModalBody>
      <ModalFooter
        left={error && <div role="alert" className={styles.createError}>{error}</div>}
        right={<>
          <Button disabled={save.isPending} onClick={() => { void close(); }}>취소</Button>
          <Button type="submit" form={formId} intent="primary" loading={save.isPending}>
            {save.isPending ? "저장 중…" : save.isError ? "다시 저장" : "설문 저장"}
          </Button>
        </>}
      />
    </AdminModal>
  );
  return <main className={styles.page}><header className={styles.header}><div><Link to={ROOT} className={styles.muted}>설문 목록</Link><h1>설문 수정</h1><p className={styles.muted}>먼저 저장하고, 대상과 질문을 확인한 뒤 응답을 시작합니다.</p></div></header>
    <form onSubmit={submit} className={styles.form}>
      {fields}
      {error && <div role="alert" className={styles.error}>{error}</div>}{save.isError && <button type="button" className={styles.button} onClick={() => { void restore(); }}>저장된 최신 설문 불러오기</button>}
      <footer className={styles.footer}><span className={styles.muted}>{dirty ? "아직 저장하지 않은 변경이 있습니다." : "학생에게 보이기 전에 내용을 확인할 수 있습니다."}</span><button type="submit" className={`${styles.button} ${styles.primary}`} disabled={save.isPending}>{save.isPending ? "저장 중…" : "설문 저장"}</button></footer>
    </form>
  </main>;
}

export function SurveyDetailPage() {
  const { surveyId } = useParams(); const id = Number(surveyId); const qc = useQueryClient();
  const [status, setStatus] = useState("all"); const [offset, setOffset] = useState(0); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [exporting, setExporting] = useState(false); const [showStats, setShowStats] = useState(false);
  const query = useQuery({ queryKey: surveyQueryKeys.detail(id), queryFn: () => surveysApi.get(id), staleTime: 0 });
  const [name, setName] = useState("");
  const search = useSearch(name.trim());
  const searching = search !== name.trim();
  const responses = useQuery({
    queryKey: surveyQueryKeys.responses(id, status, offset, search),
    queryFn: () => surveysApi.responses(id, { response_status: status, offset, search }),
    enabled: Boolean(query.data?.published_at),
    staleTime: 0, refetchOnWindowFocus: true,
  });
  // The list includes the full survey totals even when only one name or status is shown.
  // A delayed list must never reverse a more recent close or reopen.
  const fromList = responses.data?.survey;
  const survey = fromList && query.data && fromList.version >= query.data.version ? fromList : query.data;
  const statistics = useQuery({
    queryKey: [...surveyQueryKeys.statistics(id), responses.dataUpdatedAt],
    queryFn: () => surveysApi.statistics(id),
    enabled: showStats && responses.isSuccess && !responses.isFetching && !searching,
    gcTime: 0,
  });
  const action = useMutation({ mutationFn: (kind: "publish" | "close") => { if (!survey) throw new Error("설문을 먼저 불러와 주세요."); return kind === "publish" ? surveysApi.publish(id, survey.version) : surveysApi.close(id, survey.version); }, onSuccess: (saved) => { qc.setQueryData(surveyQueryKeys.detail(id), saved); void qc.invalidateQueries({ queryKey: surveyQueryKeys.root }); setNotice(saved.status === "open" ? "대상 학생의 설문 목록에 표시됩니다. 학생 또는 연결된 학부모가 응답할 수 있습니다." : "응답을 마감했습니다. 제출한 기록은 그대로 보관됩니다."); } });
  const copyLink = async () => {
    setNotice(""); setError("");
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/student/surveys/${id}`);
      setNotice("학생용 링크를 복사했습니다. 대상 학생 또는 연결된 학부모가 로그인하여 응답할 수 있습니다.");
    } catch { setError("링크를 복사하지 못했습니다. 아래 학생용 링크를 길게 누르거나 선택해 복사해 주세요."); }
  };
  const download = async () => {
    setExporting(true); setError(""); setNotice("");
    try { await downloadSurveyCsv(id, status, search); }
    catch (e) { setError(surveyError(e)); }
    finally { setExporting(false); }
  };
  if (query.isPending) return <main className={styles.page} role="status">설문을 불러오는 중…</main>;
  if (query.isError || !survey) return <main className={styles.page}><ErrorBox error={query.error} retry={() => { void query.refetch(); }} /></main>;
  return <main className={`${styles.page} ${ui.workspace}`}>
    <Link to={ROOT} className={ui.back}>설문 목록</Link>
    <header className={ui.header}>
      <div>
        <h1>{survey.title}</h1>
        <div className={styles.rowMeta}>
          <Badge tone={survey.status === "open" ? "success" : "muted"}>{SURVEY_STATUS_LABEL[survey.status]}</Badge>
          <span>{SURVEY_KIND_LABEL[survey.kind]}</span>
          {survey.status !== "closed" && <span>{surveyDate(survey.closes_at)}</span>}
          {survey.status === "draft" && survey.response_limit != null && <span>정원 {survey.response_limit}명</span>}
        </div>
      </div>
      <div className={styles.actions}>
    {survey.id === id && survey.status === "open" && survey.published_at && <StudentPushSchedule
      target={{ kind: "survey", id, title: survey.title }} disabled={action.isPending} />}
    <Link className={styles.linkButton} to={`${ROOT}/${id}/edit`}>설문 수정</Link><button type="button" className={`${styles.button} ${survey.status === "open" ? "" : styles.primary}`} disabled={action.isPending} onClick={() => action.mutate(survey.status === "open" ? "close" : "publish")}>{action.isPending ? "처리 중…" : survey.status === "open" ? "응답 마감" : survey.status === "draft" ? "응답 시작" : "다시 응답 받기"}</button></div></header>
    {survey.description && <p className={styles.description}>{survey.description}</p>}{(error || action.isError) && <ErrorBox error={error ? new Error(error) : action.error} />}{notice && <div className={styles.success} role="status">{notice}</div>}
    {survey.status === "draft" ? <section className={styles.section}><h2>배포 전 확인</h2><p>{survey.audience.mode === "all" ? "응답을 시작하면 현재 등록된 모든 학생이 참여할 수 있습니다." : `선택한 학생 ${survey.audience.student_ids.length}명에게 표시됩니다.`}</p><p className={styles.muted}>질문과 대상은 응답을 시작한 뒤에는 유지됩니다. 기간과 정원은 이후에도 수정할 수 있습니다.</p>{survey.questions.map((question, index) => <div className={styles.question} key={question.id}><strong>{index + 1}. {question.label}</strong>{question.required && <span className={styles.required}>필수</span>}<p className={styles.muted}>{questionTypes[question.type]}{question.options.length ? `: ${question.options.join(", ")}` : ""}</p></div>)}{survey.kind === "school_score" && <div className={styles.notice}>성적표 원본과 과목별 점수를 받습니다. 교직원 확인 후 성적 통계에 반영됩니다.</div>}</section> : <>
      <section className={ui.results} aria-label="설문 결과">
        {!responses.isError && <ResponseSummary survey={survey} />}
        <div className={ui.tools}>
          <div className={styles.actions}>
            <Button size="sm" intent="secondary" onClick={() => void copyLink()} leftIcon={<Link2 size={ICON.sm} aria-hidden />}>
              학생용 링크 복사
            </Button>
            <a href={`/student/surveys/${id}`} target="_blank" rel="noreferrer">학생용 설문 열기</a>
          </div>
          {survey.kind === "school_score" && <Link to="/workspace/results">성적 콘솔에서 원본 검수</Link>}
          <Button size="sm" intent="ghost" disabled={searching || responses.isFetching}
            leftIcon={<RefreshCw size={ICON.sm} aria-hidden />} onClick={() => void responses.refetch()}>
            응답 새로고침
          </Button>
          <Button size="sm" intent="secondary" onClick={() => {
            if (!showStats && !searching && !responses.isFetching) void responses.refetch();
            setShowStats(!showStats);
          }}
            aria-expanded={showStats} leftIcon={<ChartColumn size={ICON.sm} aria-hidden />}>
            {showStats ? "선택형 통계 접기" : "선택형 통계 보기"}
          </Button>
        </div>
        {showStats && !responses.isError && (statistics.isPending || responses.isFetching || searching ? <p role="status">통계를 불러오는 중…</p> :
          statistics.isError ? <ErrorBox error={statistics.error} retry={() => { void statistics.refetch(); }} /> :
          <ChoiceStatistics data={statistics.data} />)}
        <div className={ui.filters}>
          <div className={styles.tabs} aria-label="응답 상태">
            {[["all", "전체"], ["answered", "응답 완료"], ["unanswered", "미응답"]].map(([value, label]) => (
              <button type="button" key={value} aria-pressed={status === value}
                onClick={() => { setStatus(value); setOffset(0); }}>{label}</button>
            ))}
          </div>
          <label className={ui.search}>
            <Search size={ICON.sm} aria-hidden />
            <input aria-label="응답 대상 검색" type="search" value={name} placeholder="학생 이름 검색" maxLength={100}
              onChange={event => { setName(event.target.value); setOffset(0); }} />
          </label>
        </div>
        {searching || responses.isPending ? <p role="status">응답을 불러오는 중…</p> :
          responses.isError ? <ErrorBox error={responses.error} retry={() => { void responses.refetch(); }} /> :
          !responses.data.results.length ? <div className={styles.empty}>
            {offset > 0 && responses.data.count > 0 ? <>
              <p>응답 현황이 바뀌어 이 페이지에 표시할 학생이 없습니다.</p>
              <Button size="sm" intent="secondary" onClick={() => setOffset(0)}>첫 페이지로</Button>
            </> : "해당하는 학생이 없습니다."}
          </div> :
          <>
            <div className={ui.downloads}>
              <Button size="sm" intent="secondary" disabled={exporting}
                leftIcon={<Download size={ICON.sm} aria-hidden />} onClick={() => void download()}>
                {exporting ? "내려받는 중…" : "응답 내려받기"}
              </Button>
              <span>CSV · 현재 조건 {responses.data.count}명</span>
              <SurveyAttachmentDownloads key={`${id}:${status}:${offset}:${search}`} surveyId={id} rows={responses.data.results} />
            </div>
            {responses.data.results.map(row => row.response ? (
              <details key={row.student_id} className={styles.answer}>
                <summary>
                  <strong>{row.student_name}</strong>
                  <span className={ui.answerMeta}>
                    {row.response.attachments.length > 0 && <span>첨부 {row.response.attachments.length}</span>}
                    <time dateTime={row.response.updated_at}>{surveyDate(row.response.updated_at)}</time>
                    <span>응답 보기</span><ChevronDown size={ICON.sm} aria-hidden />
                  </span>
                </summary>
                <SurveyResponseContent response={row.response} />
                <Link className={styles.linkButton} to={`/workspace/students/${row.student_id}`}>학생 기록 보기</Link>
              </details>
            ) : (
              <div key={row.student_id} className={ui.waiting}>
                <strong>{row.student_name}</strong><span>아직 응답하지 않았습니다</span>
              </div>
            ))}
            <Pager offset={offset} count={responses.data.count} change={setOffset} />
          </>}
      </section>
    </>}
  </main>;
}

export function StudentSurveyHistory({ studentId }: { studentId: number }) {
  const [open, setOpen] = useState(false); const [offset, setOffset] = useState(0);
  const query = useQuery({ queryKey: surveyQueryKeys.history(studentId, offset), queryFn: () => surveysApi.studentHistory(studentId, offset), enabled: open, staleTime: 0 });
  return <details className={styles.history} onToggle={(event) => setOpen(event.currentTarget.open)}><summary>설문으로 받은 정보</summary>{open && (query.isPending ? <p role="status">응답을 불러오는 중…</p> : query.isError ? <ErrorBox error={query.error} retry={() => { void query.refetch(); }} /> : <>{!query.data.results.length && <p className={styles.muted}>아직 받은 응답이 없습니다.</p>}{query.data.results.map((response) => <details className={styles.answer} key={response.id}><summary>{response.survey_title}</summary><SurveyResponseContent response={response} /></details>)}<Pager offset={offset} count={query.data.count} change={setOffset} size={10} /></>)}</details>;
}
