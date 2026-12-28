import { assessmentKeys } from "@/shared/api/assessmentKeys";
import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { ExamPrint } from "./AcademyPrint";
import type { Breakdown } from "@/shared/api/contracts/weeklyOmr";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import RoundStrip from "./RoundStrip";
import { createPortal, flushSync } from "react-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/shared/api/axios";
import { useAuthContext } from "@/auth/context/AuthContext";
import { useJeongseongwonProgram, useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import { extractApiError } from "@/shared/utils/extractApiError";
import { duplicateStudentNames } from "./duplicateStudentNames";
import styles from "./ReviewExamReport.module.css";

export type ReviewSettings = { version: number; enabled: boolean; questions: { id: number; number: number; points: number; label: string }[] };
type SettingsDraft = {
  draft: ReviewSettings | null;
  setDraft: Dispatch<SetStateAction<ReviewSettings | null>>;
};
type Benchmark = { count: number | null; rate: number | null };
type Comparison = { class: Benchmark; school: Benchmark };
export type ReadyReport = {
  grade: number | null; date: string | null;
  rounds: {number: number; complete: boolean}[];
  sources: Breakdown[];
  leaders?: number[]; cumulative_leaders?: number[]; percentiles?: Record<string, number>;
  status: "ready"; student_name: string; lecture: string; school: string; exam: string;
  trends: (Comparison & { exam_id: number; title: string; round: number; date: string | null; question_count: number; correct: number | null; top30: number | null; score: number; max_score: number; rate: number })[];
  questions: (Comparison & { number: number; points: number; label: string; correct: boolean | null })[];
  types: { class_wrong_pct?: number | null; label: string; correct: number; attempted: number; cumulative_correct: number; cumulative_attempted: number }[];
};
const messages = {
  unconfigured: "교사가 이 시험의 실모 분석표를 설정한 뒤 확인할 수 있습니다.",
  unpublished: "시험 성적 공개 전입니다.",
  ungraded: "확정된 응시 성적이 없습니다.",
  ambiguous_session: "회차가 정해지지 않았습니다. 이 강의에서 시험을 연결한 차시를 확인해 주세요.",
};
type ExamReportState = ReadyReport | { status: keyof typeof messages };

function useReviewHost(audience: "student" | "staff") {
  const { program } = useProgram();
  const { user } = useAuthContext();
  const role = user?.tenantRole;
  return isJeongseongwon(program)
    && (audience === "student" ? role === "student" || role === "parent" : role === "teacher" || role === "staff" || role === "owner" || role === "admin");
}

function benchmark(data: Benchmark) {
  if (data.rate === null) return "—";
  return `${data.rate}%${data.count === null ? "" : ` (${data.count}명)`}`;
}

function ReportSheet({ data }: { data: ReadyReport }) {
  const last = data.trends[data.trends.length - 1];
  const wrong = data.questions.filter((q) => q.correct === false);
  const weakTypes = data.types.filter(t => t.label && t.cumulative_correct < t.cumulative_attempted)
    .sort((a, b) => a.cumulative_correct / a.cumulative_attempted - b.cumulative_correct / b.cumulative_attempted);
  return <article className={styles.report} aria-label="개인 실모 분석표">
    <header><p>{data.lecture}{data.school && ` · ${data.school}`}</p><h3>{data.student_name} · {data.exam}</h3>
      {last && <p><strong>{last.score} / {last.max_score}점</strong> · {last.rate}%</p>}
    </header>
    <RoundStrip rounds={data.rounds} />
    <h4>문항별 결과</h4>
    <p>반·학교 열은 채점된 문항의 오답률입니다. 비교 비공개 또는 표본 부족은 —로 표시합니다.</p>
    <table><thead><tr><th>문항</th><th>유형</th><th>배점</th><th>결과</th><th>반</th><th>학교</th></tr></thead>
      <tbody>{data.questions.map(q => <tr key={q.number}><th scope="row">{q.number}번</th><td>{q.label || "미지정"}</td><td>{q.points}</td>
        <td>{q.correct === null ? "미기록" : q.correct ? "정답" : "오답"}</td><td>{benchmark(q.class)}</td><td>{benchmark(q.school)}</td></tr>)}</tbody></table>
    <section className={styles.second}><h4>회차별 성취도</h4>
      <p>처음 응시한 점수를 만점 대비 비율로 비교합니다. 학교는 이 강의에서 같은 학교로 등록된 응시자입니다.</p>
      <table><thead><tr><th>회차·시험</th><th>내 점수</th><th>내 득점률</th><th>반 평균</th><th>학교 평균</th></tr></thead>
        <tbody>{data.trends.map(r => <tr key={r.exam_id}><th scope="row">{r.round}차시 · {r.title}</th><td>{r.score}/{r.max_score}</td><td>{r.rate}%</td>
          <td>{benchmark(r.class)}</td><td>{benchmark(r.school)}</td></tr>)}</tbody></table>
      <h4>복습할 문항</h4><p>{wrong.length ? wrong.map(q => `${q.number}번 · ${q.label || "유형 미지정"}`).join(" / ") : "채점 기록에 오답이 없습니다."}</p>
      <h4>유형별 성취도</h4>
      {weakTypes.length > 0 && <p><strong>집중 복습 유형</strong> · {weakTypes.map(t =>
        `${t.label} (누적 오답 ${t.cumulative_attempted - t.cumulative_correct}/${t.cumulative_attempted}문항)`).join(" / ")}</p>}
      {data.types.length ? <table><thead><tr><th>유형</th><th>이번 정답 / 풀이</th><th>누적 정답 / 풀이</th></tr></thead>
        <tbody>{data.types.map(t => <tr key={t.label}><th scope="row">{t.label || "미지정"}</th><td>{t.correct} / {t.attempted}</td>
          <td>{t.cumulative_correct} / {t.cumulative_attempted}</td></tr>)}</tbody></table> : <p>유형별 문항 채점 기록이 없습니다.</p>}
    </section>
  </article>;
}

function Report({ url }: { url: string }) {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const end = () => setPrinting(false);
    window.addEventListener("afterprint", end);
    return () => window.removeEventListener("afterprint", end);
  }, []);
  const query = useQuery({ queryKey: assessmentKeys.exam(url, getParentStudentId()), queryFn: async () => (await api.get<ExamReportState>(url)).data, refetchOnMount: "always" });
  const refresh = <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching}>분석표 다시 불러오기</button>;
  if (query.isError) return <div role="alert">실모 분석표를 불러오지 못했습니다. {refresh}</div>;
  if (!query.data) return <p role="status">실모 분석표를 불러오는 중…</p>;
  if (query.data.status !== "ready") return <p role="status">{messages[query.data.status]} {refresh}</p>;
  const sheet = <ReportSheet data={query.data} />;
  return <>{sheet}<div className={styles.actions}>{refresh}<button type="button" onClick={() => {
    flushSync(() => setPrinting(true));
    window.print();
  }}>실모 분석표 인쇄·PDF 저장</button></div>
    {printing && createPortal(<div className={styles.print}><ExamPrint data={query.data} /></div>, document.body)}</>;
}

function SettingsEditor({ examId, draft, setDraft, onSaved }: SettingsDraft & { examId: number; onSaved: () => void }) {
  const url = `/results/admin/exams/${examId}/review-report/settings/`;
  const client = useQueryClient();
  const query = useQuery({ queryKey: assessmentKeys.settings(examId), queryFn: async () => (await api.get<ReviewSettings>(url)).data, refetchOnMount: "always" });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const current = draft ?? query.data;
  const change = (next: ReviewSettings) => { setDraft(next); setSaved(false); };
  async function save() {
    if (!current || saving) return;
    setSaving(true); setError(""); setSaved(false);
    try {
      const result = await api.put<ReviewSettings>(url, { enabled: current.enabled, version: current.version, questions: current.questions.map(({ id, label }) => ({ id, label })) });
      client.setQueryData(assessmentKeys.settings(examId), result.data);
      setDraft(latest => latest === draft ? null : latest);
      setSaved(true); onSaved();
    } catch (e) { setError(extractApiError(e, "유형 설정 저장에 실패했습니다. 입력 내용을 확인하고 다시 저장해 주세요.")); }
    finally { setSaving(false); }
  }
  async function reload() {
    const latest = await query.refetch();
    if (latest.isSuccess) { setDraft(currentDraft => currentDraft === draft ? null : currentDraft); setError(""); setSaved(false); }
    else setError("최신 설정을 불러오지 못했습니다.");
  }
  if (!current) return query.isError ? <p role="alert">설정을 불러오지 못했습니다. <button type="button" onClick={() => void reload()}>설정 다시 불러오기</button></p> : <p role="status">설정을 불러오는 중…</p>;
  return <fieldset disabled={saving}><legend>시험별 분석표 설정</legend>
    <label><input type="checkbox" checked={current.enabled} onChange={e => change({ ...current, enabled: e.target.checked })} /> 이 시험을 실모 분석에 포함</label>
    <p>출처도 분석하려면 유형 뒤에 구분선을 넣어 주세요. 예) 어법 | 고2 11월 29번</p><div className={styles.inputs}>{current.questions.map((q, index) => <label key={q.id}>{q.number}번 유형
      <input maxLength={160} placeholder="유형 | 출처" value={q.label} onChange={e => change({ ...current, questions: current.questions.map((row, i) => i === index ? { ...row, label: e.target.value } : row) })} />
    </label>)}</div>
    {error && <p role="alert">{error} <button type="button" onClick={() => void reload()}>내 입력을 버리고 최신 설정 불러오기</button></p>}
    {saved && <p role="status">분석표 설정을 저장했습니다.</p>}
    <button type="button" onClick={() => void save()}>{saving ? "저장 중…" : "유형 설정 저장"}</button>
  </fieldset>;
}

type Roster = { enrollment_id: number; student_name: string | null; lecture_title?: string | null };
type StaffReportProps = SettingsDraft & { examId: number; rows: Roster[] };

export function StaffReviewExamReport(props: StaffReportProps) {
  return useJeongseongwonProgram() ? <AuthorizedStaffReport {...props} /> : null;
}

function AuthorizedStaffReport({ examId, rows, draft, setDraft }: StaffReportProps) {
  const allowed = useReviewHost("staff");
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(false);
  const [selected, setSelected] = useState(0);
  const [revision, setRevision] = useState(0);
  if (!allowed) return null;
  const duplicates = duplicateStudentNames(rows);
  return <section className={styles.panel} aria-label="실모 분석표"><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>실모 분석표</button>
    {draft && (!open || !edit) && <span className={styles.draft}>작성 중인 문항 유형이 있습니다.</span>}
    {open && <><div className={styles.actions}>
      <button type="button" aria-expanded={edit} onClick={() => setEdit(!edit)}>문항 유형 설정</button>
      <label>분석할 학생 <select value={rows.some(r => r.enrollment_id === selected) ? selected : 0} onChange={e => setSelected(Number(e.target.value))}>
        <option value={0}>학생 선택</option>{rows.map(r => {
          const name = r.student_name?.trim();
          const label = name && !duplicates.has(name) ? name
            : [name, `수강번호 ${r.enrollment_id}`, r.lecture_title].filter(Boolean).join(" · ");
          return <option key={r.enrollment_id} value={r.enrollment_id}>{label}</option>;
        })}</select></label>
    </div>{edit && <SettingsEditor examId={examId} draft={draft} setDraft={setDraft} onSaved={() => setRevision(x => x + 1)} />}
    {rows.some(r => r.enrollment_id === selected) && <Report key={`${selected}-${revision}`} url={`/results/admin/exams/${examId}/review-report/${selected}/`} />}</>}
  </section>;
}

export function StudentReviewExamReport({ examId }: { examId: number }) {
  const allowed = useReviewHost("student");
  const [open, setOpen] = useState(false);
  if (!allowed) return null;
  return <section className={styles.panel} aria-label="실모 분석표"><button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>내 실모 분석표</button>
    {open && <Report url={`/results/me/exams/${examId}/review-report/`} />}</section>;
}
