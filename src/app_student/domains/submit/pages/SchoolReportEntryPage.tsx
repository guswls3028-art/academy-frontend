import { useRef, useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, Navigate } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import {
  fetchChildPhotoStatus, fetchOwnSchoolReport, saveOwnSchoolReport, schoolReportKeys, submitReportPhoto,
  type SchoolReportPeriod, type SchoolReportSubject,
} from "@/shared/api/contracts/schoolReports";
import { isStudentSupportWindow } from "@/shared/auth/supportPreviewSession";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import ReportPhotoForm, { PhotoReceived } from "./ReportPhotoForm";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import SchoolReportPeriodPicker from "@/shared/product/schoolReports/SchoolReportPeriodPicker";
import { useReportPeriod } from "@/shared/product/schoolReports/useReportPeriod";
import { periodKey, schoolReportPeriodLabel } from "@/shared/product/schoolReports/period";
import SchoolReportScoreList from "@/shared/product/schoolReports/SchoolReportScoreList";
import { useConfirm } from "@/shared/ui/confirm";
import { extractApiError } from "@/shared/utils/extractApiError";
import StudentPageShell from "@student/shared/ui/pages/StudentPageShell";
import EmptyState from "@student/layout/EmptyState";
import styles from "./SchoolReportEntryPage.module.css";

type DraftRow = { id: number; subject: string; score: string; max: string };
const MAX_SUBJECTS = 20;
const DECIMAL_SCORE = /^\d+(?:\.\d{1,2})?$/;

function emptyRow(id: number): DraftRow {
  return { id, subject: "", score: "", max: "100" };
}

export default function SchoolReportEntryPage() {
  const { user } = useAuth();
  const [period, setPeriod] = useReportPeriod();
  const filePath = "/student/submit/score?" + periodKey(period);
  const parent = user?.tenantRole === "parent";
  if (parent && period.source) return <Navigate to={filePath} replace />;
  return (
    <StudentPageShell
      title="학교 성적표 제출"
      actions={!period.source && <Link className="stu-btn stu-btn--secondary" to={filePath}>파일로 제출</Link>}
    >
      {parent ? <ParentPhoto key={periodKey(period)} period={period} onPeriodChange={setPeriod} /> : <SchoolReportEntry
        key={periodKey(period)}
        period={period}
        onPeriodChange={setPeriod}
      />}
    </StudentPageShell>
  );
}

function ParentPhoto({ period, onPeriodChange }: {
  period: SchoolReportPeriod; onPeriodChange: (next: SchoolReportPeriod) => void;
}) {
  const { user } = useAuth();
  const [busy, setBusy] = useState(false);
  const child = user?.linkedStudents?.find(item => item.id === getParentStudentId());
  return <div className={styles.page}>
    <SchoolReportPeriodPicker period={period} disabled={busy} onChange={onPeriodChange} />
    <section className={`stu-panel ${styles.panel}`}>
      {child && !isStudentSupportWindow() ? <>
        <header className={styles.panelHeading}><h2>{child.name} · {schoolReportPeriodLabel(period)} 성적표</h2></header>
        <ChildPhoto period={period} childId={child.id} onBusy={setBusy} />
        {!busy && <Link className="stu-btn stu-btn--secondary" to={"/student/submit/score?" + periodKey(period)}>점수와 함께 사진·PDF 제출</Link>}
      </> : <p role="alert">제출할 자녀를 먼저 선택해 주세요.</p>}
    </section>
  </div>;
}

function ChildPhoto({ period, childId, onBusy }: {
  period: SchoolReportPeriod; childId: number; onBusy: (busy: boolean) => void;
}) {
  const status = useQuery({
    queryKey: studentQueryKeys.reportPhoto(childId, periodKey(period)),
    queryFn: ({ signal }) => fetchChildPhotoStatus(period, childId, signal),
    staleTime: 0, gcTime: 0, refetchOnWindowFocus: true, retry: false,
  });
  if (status.isPending) return <p role="status">성적표 접수 여부를 확인하는 중…</p>;
  if (status.isError) return <EmptyState title="성적표 접수 여부를 확인하지 못했어요" onRetry={() => void status.refetch()} />;
  if (status.data === "submitted") return <PhotoReceived />;
  return <PhotoUpload period={period} childId={childId} onBusy={onBusy} />;
}

function PhotoUpload({ period, childId, onBusy }: {
  period: SchoolReportPeriod; childId?: number; onBusy: (busy: boolean) => void;
}) {
  const qc = useQueryClient();
  return <ReportPhotoForm onBusy={onBusy} upload={async (photo, signal) => {
    if (isStudentSupportWindow() || childId !== (getParentStudentId() ?? undefined)) throw new Error("제출할 학생을 다시 확인해 주세요.");
    try {
      await submitReportPhoto(period, photo, signal, childId);
    } catch (failure) {
      throw new Error(extractApiError(failure, "사진을 보내지 못했어요. 연결을 확인하고 다시 시도해 주세요."));
    }
    if (childId != null) {
      const key = studentQueryKeys.reportPhoto(childId, periodKey(period));
      await qc.cancelQueries({ queryKey: key });
      if (signal.aborted) return;
      onBusy(false);
      qc.setQueryData(key, "submitted");
    }
    void qc.invalidateQueries({ queryKey: schoolReportKeys.all });
    void qc.invalidateQueries({ queryKey: studentQueryKeys.inventoryRoot });
  }} />;
}

function SchoolReportEntry({ period, onPeriodChange }: {
  period: SchoolReportPeriod;
  onPeriodChange: (period: SchoolReportPeriod) => void;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const readOnly = isStudentSupportWindow();
  const nextId = useRef(1);
  const [rows, setRows] = useState<DraftRow[] | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [sendingPhoto, setSendingPhoto] = useState(false);
  const report = useQuery({
    queryKey: schoolReportKeys.own(period),
    queryFn: ({ signal }) => fetchOwnSchoolReport(period, signal),
    staleTime: 0, refetchOnWindowFocus: true,
  });
  const save = useMutation({
    mutationFn: (subjects: SchoolReportSubject[]) => saveOwnSchoolReport(period, subjects),
    onSuccess: (result) => {
      qc.setQueryData(schoolReportKeys.own(period), result);
      void qc.invalidateQueries({ queryKey: schoolReportKeys.outstandingRoot });
      setRows(null);
      setDirty(false);
      setError("");
      setSaved(true);
    },
    onError: (failure) => setError(extractApiError(failure, "성적표를 저장하지 못했습니다. 다시 시도해 주세요.")),
  });

  async function changePeriod(next: SchoolReportPeriod) {
    if (periodKey(next) === periodKey(period)) return;
    if (dirty && !await confirm({
      title: "시험 구분을 바꿀까요?",
      message: "입력 중인 점수는 아직 제출되지 않았습니다.",
      confirmText: "시험 구분 바꾸기",
    })) return;
    onPeriodChange(next);
  }

  function startEditing() {
    const currentRows = report.data?.direct_scores.map((item) => ({
      id: nextId.current++,
      subject: item.subject,
      score: String(item.score),
      max: String(item.max_score),
    })) ?? [];
    setRows(currentRows.length ? currentRows : [emptyRow(nextId.current++)]);
    setDirty(false);
    setSaved(false);
  }

  function updateRow(id: number, key: "subject" | "score" | "max", value: string) {
    setRows((previous) => previous?.map((row) => row.id === id ? { ...row, [key]: value } : row) ?? null);
    setDirty(true);
    setError("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!rows || save.isPending || readOnly) return;
    const subjects: SchoolReportSubject[] = [];
    const seen = new Set<string>();
    for (const [index, row] of rows.entries()) {
      const subject = row.subject.trim().replace(/\s+/g, " ");
      const score = Number(row.score);
      const max = Number(row.max);
      if (!subject || !DECIMAL_SCORE.test(row.score) || !DECIMAL_SCORE.test(row.max) || max <= 0 || score > max || max > 99_999.99) {
        setError(`${index + 1}번째 과목명과 점수를 확인해 주세요. 받은 점수는 0점부터 만점까지 입력할 수 있어요.`);
        return;
      }
      const subjectKey = subject.normalize("NFKC").toLowerCase();
      if (seen.has(subjectKey)) {
        setError(`'${subject}' 과목이 두 번 입력됐어요.`);
        return;
      }
      seen.add(subjectKey);
      subjects.push({ subject, score, max_score: max });
    }
    setError("");
    save.mutate(subjects);
  }

  return (
    <div className={styles.page}>
      <SchoolReportPeriodPicker available={report.data?.available_periods} period={period} disabled={save.isPending || sendingPhoto} onChange={(next) => void changePeriod(next)} />
      {report.isPending ? <p role="status" className={styles.muted}>성적표를 불러오는 중…</p>
        : report.isError ? (
          <EmptyState title="성적표를 불러오지 못했습니다" onRetry={() => void report.refetch()} />
        ) : (
          <section className={`stu-panel ${styles.panel}`} aria-labelledby="school-report-form-title">
            <header className={styles.panelHeading}>
              <h2 id="school-report-form-title">{schoolReportPeriodLabel(period)} 성적표</h2>
              <span className={styles.status} data-submitted={report.data.status === "submitted"}>
                {report.data.status === "submitted" ? "제출 완료" : "미제출"}
              </span>
            </header>
            {saved && <p className={styles.success} role="status">{report.data.require_evidence && !report.data.has_evidence
              ? "점수를 저장했습니다. 성적표 원본을 올려야 제출이 완료됩니다." : "성적표를 제출했습니다."}</p>}
            {rows ? (
              <form className={styles.form} onSubmit={submit} noValidate>
                <fieldset className={styles.fieldset} disabled={save.isPending}>
                  <legend className={styles.muted}>학교 성적표에 나온 과목명과 점수를 입력하세요.</legend>
                  {rows.map((row, index) => (
                    <div key={row.id} className={styles.row}>
                      <label className={styles.subject}>
                        과목
                        <input
                          aria-label={`과목 ${index + 1}`}
                          maxLength={50}
                          value={row.subject}
                          placeholder="예: 수학"
                          onChange={(event) => updateRow(row.id, "subject", event.target.value)}
                        />
                      </label>
                      <label>
                        받은 점수
                        <input
                          aria-label={`받은 점수 ${index + 1}`}
                          inputMode="decimal"
                          maxLength={8}
                          value={row.score}
                          onChange={(event) => updateRow(row.id, "score", event.target.value)}
                        />
                      </label>
                      <label>
                        만점
                        <input
                          aria-label={`만점 ${index + 1}`}
                          inputMode="decimal"
                          maxLength={8}
                          value={row.max}
                          onChange={(event) => updateRow(row.id, "max", event.target.value)}
                        />
                      </label>
                      {rows.length > 1 && (
                        <button
                          type="button"
                          className={`stu-btn stu-btn--secondary ${styles.remove}`}
                          aria-label={`과목 ${index + 1} 삭제`}
                          onClick={() => {
                            setRows(rows.filter((item) => item.id !== row.id));
                            setDirty(true);
                            setError("");
                          }}
                        >삭제</button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    className="stu-btn stu-btn--secondary"
                    disabled={rows.length >= MAX_SUBJECTS}
                    onClick={() => {
                      setRows([...rows, emptyRow(nextId.current++)]);
                      setDirty(true);
                    }}
                  >+ 과목 추가</button>
                </fieldset>
                {error && <p className={styles.error} role="alert">{error}</p>}
                <div className={styles.actions}>
                  <button type="button" className="stu-btn stu-btn--secondary" disabled={save.isPending} onClick={() => {
                    setRows(null);
                    setDirty(false);
                    setError("");
                  }}>취소</button>
                  <button className="stu-btn stu-btn--primary" type="submit" disabled={save.isPending}>
                    {save.isPending ? "제출 중…" : "성적표 제출"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                {!period.source && !readOnly && <div className={styles.photo}>
                  <strong>{report.data.require_evidence && !report.data.has_evidence ? "선생님이 성적표 원본을 요청했어요" : report.data.has_evidence ? "성적표 원본을 받았어요" : "사진 한 장으로 제출"}</strong>
                  {!report.data.has_evidence && <PhotoUpload period={period} onBusy={setSendingPhoto} />}
                  {report.data.has_evidence && !report.data.scores.length && <span>제출이 끝났어요. 점수는 선생님이 확인한 뒤 반영돼요.</span>}
                  {!sendingPhoto && !report.data.has_evidence && <span>점수도 직접 보내거나 PDF를 올리려면 아래에서 제출하세요.</span>}
                  {!sendingPhoto && <Link className="stu-btn stu-btn--secondary" to={`/student/submit/score?${periodKey(period)}`}>
                    {report.data.has_evidence ? "새 성적표 원본 제출" : "성적표 사진·PDF 제출"}
                  </Link>}
                </div>}
                {report.data.scores.length > 0
                  ? <SchoolReportScoreList report={report.data} />
                  : period.source && <p className={styles.muted}>성적표 원본과 영역별 점수를 함께 제출해 주세요.</p>}
                {!readOnly && (period.source ?
                  <Link className="stu-btn stu-btn--primary" to={`/student/submit/score?${periodKey(period)}`}>모의고사 성적표 제출</Link> :
                  !sendingPhoto && !report.data.require_evidence && <button type="button" className="stu-btn stu-btn--secondary" onClick={startEditing}>
                    {report.data.direct_scores.length > 0 ? "입력한 점수 수정" : "점수 직접 입력"}
                  </button>
                )}
              </>
            )}
          </section>
        )}
    </div>
  );
}
