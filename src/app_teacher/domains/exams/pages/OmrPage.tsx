// PATH: src/app_teacher/domains/exams/pages/OmrPage.tsx
// OMR 관리 — 답안지 PDF 다운로드 + 카메라/파일로 스캔 업로드
import { lazy, Suspense, useState, useEffect, useId, useMemo, useRef } from "react";
import { useParams, useNavigate } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Switch } from "antd";
import { EmptyState, ICON } from "@/shared/ui/ds";
import { ChevronLeft, Download, Upload, Camera, Check } from "@teacher/shared/ui/Icons";
import { EmptyActionButton } from "@teacher/shared/ui/EmptyActionButton";
import { Card } from "@teacher/shared/ui/Card";
import { Badge } from "@teacher/shared/ui/Badge";
import { teacherToast } from "@teacher/shared/ui/teacherToast";
import { fetchOMRDefaults, downloadOMRPdf, submitOMR, fetchExam } from "../api";
import { fetchExamResults as fetchExamResultRows } from "@teacher/domains/results/statsApi";
import { fetchExamEnrollmentRows } from "@/shared/api/contracts/examEnrollments";
import { normalizeExam } from "../normalizers";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import { teacherExamsQueryKeys } from "../queryKeys";
import styles from "./OmrPage.module.css";
import { AdminOmrBatchUploadBox, OmrGradeSheetDialog } from "@admin/domains/submissions/public/omrUpload";
import { OmrEssayScoreMarksOption, useOmrEssayScoreMarks } from "@admin/domains/exams/public/omrEssayScoreMarks";

const Review = lazy(() => import("@admin/domains/results/public/OmrReviewWorkspace"));

type TeacherExamResultRow = {
  submission_id?: number | null;
  submission_status?: string | null;
  is_provisional?: boolean | null;
  grading_status?: string | null;
  id?: number | string | null;
  enrollment?: number | string | null;
  enrollment_id?: number | string | null;
  submitted_at?: string | null;
  exam_score?: number | null;
  final_score?: number | null;
  total_score?: number | null;
  exam_max_score?: number | null;
  final_max_score?: number | null;
  max_score?: number | null;
  student_name?: string | null;
  student?: { name?: string | null } | null;
  profile_photo_url?: string | null;
  lecture_title?: string | null;
  lecture_color?: string | null;
  lecture_chip_label?: string | null;
};

const MAX_MC_COUNT = 60;
const MAX_ESSAY_COUNT = 20;
const MAX_MC_WITH_OPTIONAL_ESSAY_AREA = 40;

export default function OmrPage() {
  const { examId } = useParams<{ examId: string }>();
  const navigate = useNavigate();
  const eid = Number(examId);
  const validExamId = Number.isInteger(eid) && eid > 0;
  const qc = useQueryClient();

  const [mcCount, setMcCount] = useState(20);
  const [essayCount, setEssayCount] = useState(0);
  const [includeOptionalEssayArea, setIncludeOptionalEssayArea] = useState(true);
  const [nChoices, setNChoices] = useState(5);
  const [printOptions, setPrintOptions] = useState<"initial" | "open" | "closed">("initial");
  const [uploadTarget, setUploadTarget] = useState<number | null>(null);
  const [gradeTarget, setGradeTarget] = useState<number>();
  const [reviewTarget, setReviewTarget] = useState<number>();
  /** 업로드 후 자동 채점 진행 중인 enrollment 추적 — 결과 도착 시 자동 해제 */
  const [pendingScoring, setPendingScoring] = useState<Set<number>>(new Set());
  /** 무한 폴링 차단: enrollment_id별 시작 시각 (ms). 5분 후 강제 해제. */
  const pendingStartedAtRef = useRef<Map<number, number>>(new Map());

  const examQ = useQuery({
    queryKey: teacherExamsQueryKeys.exam(eid),
    queryFn: async () => normalizeExam(await fetchExam(eid)),
    enabled: validExamId,
  });
  const exam = examQ.data;
  const sessionIds = useMemo(
    () => (exam?.session_ids ?? []).filter((id): id is number => Number.isFinite(id)),
    [exam?.session_ids],
  );

  const defaultsQ = useQuery({
    queryKey: teacherExamsQueryKeys.omrDefaults(eid),
    queryFn: () => fetchOMRDefaults(eid),
    enabled: validExamId,
    staleTime: 0,
  });
  const defaults = defaultsQ.data;
  const matchesExam = defaults !== undefined && mcCount === defaults.mc_count && essayCount === defaults.essay_count;
  // 처음에는 기본값만 사용한다. 설정을 펼친 뒤에는 닫아도 같은 저장 결과로 인쇄한다.
  const loadMarks = printOptions !== "initial" && defaults?.print_by_default !== undefined && defaults.essay_count > 0;
  const marks = useOmrEssayScoreMarks(eid, loadMarks, teacherToast);
  const showMarks = loadMarks && matchesExam;
  const scoreGrid = showMarks ? marks.requestGrid
    : essayCount > 0 && defaults?.print_by_default !== undefined ? "auto" : undefined;

  const resultsQ = useQuery({
    queryKey: teacherExamsQueryKeys.examResults(eid),
    queryFn: () => fetchExamResultRows(eid),
    enabled: validExamId,
    // 채점 대기 중이면 5초 폴링 — 결과 자동 갱신
    refetchInterval: pendingScoring.size > 0 ? 5000 : false,
  });
  const results = resultsQ.data;
  const rosterQ = useQuery({
    queryKey: teacherExamsQueryKeys.omrEnrollments(eid, sessionIds),
    queryFn: async () => {
      const responses = await Promise.all(
        sessionIds.map((sessionId) => fetchExamEnrollmentRows({ examId: eid, sessionId })),
      );
      const rowsByEnrollment = new Map<number, NonNullable<typeof responses[number]["items"]>[number]>();
      for (const response of responses) {
        for (const row of response.items ?? []) {
          const existing = rowsByEnrollment.get(row.enrollment_id);
          rowsByEnrollment.set(row.enrollment_id, existing ? { ...existing, is_selected: existing.is_selected || row.is_selected } : row);
        }
      }
      return Array.from(rowsByEnrollment.values());
    },
    enabled: validExamId && sessionIds.length > 0,
  });
  const rosterRows = useMemo(() => rosterQ.data ?? [], [rosterQ.data]);
  const rawResultRows = useMemo(() => (results ?? []) as TeacherExamResultRow[], [results]);
  const resultRows = useMemo(() => {
    const selectedRows = rosterRows.filter((row) => row.is_selected);
    if (selectedRows.length === 0) return rawResultRows;

    const resultByEnrollment = new Map<number, TeacherExamResultRow>();
    for (const row of rawResultRows) {
      const enrollmentId = getEnrollmentId(row);
      if (enrollmentId != null) resultByEnrollment.set(enrollmentId, row);
    }

    return selectedRows.map((row): TeacherExamResultRow => {
      const fromResult = resultByEnrollment.get(row.enrollment_id);
      if (fromResult) {
        return {
          ...fromResult,
          student_name: fromResult.student_name ?? row.student_name,
          profile_photo_url: fromResult.profile_photo_url ?? row.profile_photo_url ?? null,
          lecture_title: fromResult.lecture_title ?? row.lecture_title ?? null,
          lecture_color: fromResult.lecture_color ?? row.lecture_color ?? null,
          lecture_chip_label: fromResult.lecture_chip_label ?? row.lecture_chip_label ?? null,
        };
      }
      return {
        id: `enrollment-${row.enrollment_id}`,
        enrollment_id: row.enrollment_id,
        student_name: row.student_name,
        profile_photo_url: row.profile_photo_url ?? null,
        lecture_title: row.lecture_title ?? null,
        lecture_color: row.lecture_color ?? null,
        lecture_chip_label: row.lecture_chip_label ?? null,
        max_score: exam?.max_score ?? null,
        exam_max_score: exam?.max_score ?? null,
      };
    });
  }, [exam?.max_score, rawResultRows, rosterRows]);

  // 결과가 갱신되면 채점 완료된 enrollment를 pendingScoring에서 제거
  // + 5분 경과한 미완료 항목도 강제 해제 (백엔드 영구 실패 시 무한 폴링 차단)
  useEffect(() => {
    if (pendingScoring.size === 0) return;
    const TIMEOUT_MS = 5 * 60 * 1000;
    const now = Date.now();
    setPendingScoring((prev) => {
      const next = new Set(prev);
      let changed = false;
      for (const eid of prev) {
        const row = resultRows.find((r) => getEnrollmentId(r) === eid);
        const completed = !!(row && (getResultScore(row) != null || needsReview(row)));
        const startedAt = pendingStartedAtRef.current.get(eid) ?? now;
        const expired = now - startedAt > TIMEOUT_MS;
        if (completed || expired) {
          next.delete(eid);
          pendingStartedAtRef.current.delete(eid);
          changed = true;
          if (expired && !completed) {
            teacherToast.error("자동 채점이 시간 초과됐어요. 결과를 새로고침해 확인해 주세요.");
          }
        }
      }
      return changed ? next : prev;
    });
  }, [resultRows, resultsQ.dataUpdatedAt, pendingScoring]);

  const pendingCount = pendingScoring.size;

  useEffect(() => {
    if (defaults) {
      setMcCount(clampInt(defaults.mc_count, 0, MAX_MC_COUNT));
      setEssayCount(clampInt(defaults.essay_count, 0, MAX_ESSAY_COUNT));
      setIncludeOptionalEssayArea(defaults.include_optional_essay_area ?? true);
      setNChoices(defaults.n_choices);
    }
  }, [defaults]);

  const downloadMut = useMutation({
    mutationFn: () => downloadOMRPdf(eid, {
      ...(scoreGrid ? { essay_score_grid: scoreGrid } : {}),
      ...(defaults && matchesExam ? {
        choice_question_numbers: defaults.choice_question_numbers,
        essay_question_numbers: defaults.essay_question_numbers,
      } : {}),
      exam_title: defaults?.exam_title ?? exam?.title,
      lecture_name: defaults?.lecture_name,
      session_name: defaults?.session_name,
      mc_count: mcCount,
      essay_count: essayCount,
      include_optional_essay_area: includeOptionalEssayArea,
      n_choices: nChoices,
    }),
    onSuccess: () => teacherToast.success("OMR PDF를 다운로드했습니다."),
    onError: () => teacherToast.error("다운로드에 실패했습니다."),
  });

  if (!validExamId) {
    return (
      <EmptyState
        scope="panel"
        tone="error"
        title="올바르지 않은 시험 주소입니다"
        actions={<EmptyActionButton variant="secondary" onClick={() => navigate(-1)}>시험으로 돌아가기</EmptyActionButton>}
      />
    );
  }

  if (examQ.isLoading || defaultsQ.isLoading) {
    return <EmptyState scope="panel" tone="loading" title="불러오는 중…" />;
  }

  if (examQ.isError || defaultsQ.isError) {
    return (
      <EmptyState
        scope="panel"
        tone="error"
        title="OMR 시험 정보를 불러오지 못했습니다"
        actions={
          <EmptyActionButton
            variant="secondary"
            onClick={() => {
              void examQ.refetch();
              void defaultsQ.refetch();
            }}
          >
            다시 시도
          </EmptyActionButton>
        }
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 py-0.5">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className={`${styles.backButton} flex p-1 cursor-pointer`}
        >
          <ChevronLeft size={ICON.lg} />
        </button>
        <h1 className={`${styles.title} text-[17px] font-bold min-w-0 flex-1 [overflow-wrap:anywhere]`}>
          OMR · {defaults?.exam_title ?? exam?.title ?? "시험"}
        </h1>
      </div>

      <Card>
        <h2 className={`${styles.title} text-sm font-bold mb-2`}>스캔 업로드 · 학생 자동 연결</h2>
        <AdminOmrBatchUploadBox key={eid} examId={eid} examTitle={defaults?.exam_title ?? exam?.title ?? "시험"}
          sessionId={sessionIds.length === 1 ? sessionIds[0] : undefined}
          onUploaded={() => void resultsQ.refetch()} />
      </Card>
      {/* OMR 설정 */}
      <Card>
        <details onToggle={event => setPrintOptions(event.currentTarget.open ? "open" : "closed")}>
        <summary className={`${styles.title} text-sm font-bold mb-2 cursor-pointer`}>답안지 문항 수와 인쇄 설정</summary>
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <Fld label="객관식 문항 수" value={mcCount} onChange={setMcCount} min={0} max={MAX_MC_COUNT} />
            <Fld label="서술형 문항 수" value={essayCount} onChange={setEssayCount} min={0} max={MAX_ESSAY_COUNT} />
          </div>
          <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--color-border-divider)] bg-[var(--color-bg-surface-soft)] px-3 py-2.5">
            <div className="min-w-0 flex-1">
              <div className={`${styles.title} text-[12px] font-bold`}>서술형 작성 공간</div>
              <div className={`${styles.mutedText} mt-0.5 text-[11px] leading-relaxed [word-break:keep-all]`}>
                {essayCount > 0
                  ? "서술형 문항이 있어 항상 표시됩니다."
                  : mcCount > MAX_MC_WITH_OPTIONAL_ESSAY_AREA
                    ? `객관식 ${MAX_MC_WITH_OPTIONAL_ESSAY_AREA + 1}문항부터는 자동으로 숨겨집니다.`
                    : mcCount > 0
                      ? "객관식 전용 답안지의 오른쪽 빈 작성 공간을 표시합니다."
                      : "문항 수를 입력하면 설정할 수 있습니다."}
              </div>
            </div>
            <Switch
              aria-label="서술형 작성 공간 표시"
              checked={essayCount > 0 || (
                essayCount === 0
                && mcCount > 0
                && mcCount <= MAX_MC_WITH_OPTIONAL_ESSAY_AREA
                && includeOptionalEssayArea
              )}
              onChange={setIncludeOptionalEssayArea}
              disabled={
                essayCount > 0
                || mcCount <= 0
                || mcCount > MAX_MC_WITH_OPTIONAL_ESSAY_AREA
              }
            />
          </div>
          <Fld label="객관식 선택지 수" value={nChoices} onChange={setNChoices} min={5} max={5} />
          {showMarks && printOptions === "open" && <OmrEssayScoreMarksOption marks={marks} disabled={downloadMut.isPending} />}
          {defaults && !matchesExam && (
            <button type="button" className={styles.scanButton} onClick={() => {
              setMcCount(defaults.mc_count);
              setEssayCount(defaults.essay_count);
            }}>시험 문항 수로 되돌리기</button>
          )}
        </div>
        </details>

        {defaults && !matchesExam && (
          <p role="status" className="mt-3 text-sm">스캔용 답안지를 인쇄하려면 문항 수를 시험과 같게 맞추세요.</p>
        )}
        {matchesExam && essayCount > 0 && defaults?.auto_apply_supported && !(showMarks && printOptions === "open") && (
          <p role={showMarks && marks.readError ? "alert" : "status"} className="mt-3 text-sm">
            <Badge tone="info" size="xs">교사 채점란 Beta</Badge>{" "}
            {showMarks
              ? marks.help
              : defaults.essay_score_marks
                ? "선생님이 문항마다 점수를 칠하면 스캔 후 자동으로 합산·확정합니다. 0점도 칠하세요. 9점 이상은 숫자를 더합니다(15점 = 7+8)."
                : defaults.print_by_default
                  ? "수기용 점수 칸을 인쇄합니다. 스캔 전에 점수란을 확인하고 채점 결과에서 빠진 점수를 입력하세요."
                  : "교사 채점란 없이 인쇄합니다. 스캔 후 채점 결과에서 서술형 점수를 입력하세요."}
          </p>
        )}
        {mcCount + essayCount === 0 && <p role="alert" className="mt-3 text-sm">문항 수를 1개 이상 입력하세요.</p>}
        <button
          type="button"
          onClick={() => downloadMut.mutate()}
          disabled={downloadMut.isPending || marks.printBlocked || mcCount + essayCount === 0}
          className={`${styles.primaryActionButton} flex items-center justify-center gap-2 w-full text-sm font-bold cursor-pointer mt-3`}
        >
          <Download size={ICON.xs} /> {downloadMut.isPending ? "생성 중…" : "OMR PDF 다운로드"}
        </button>
      </Card>

      {/* 개별 촬영·학생 지정 경로 */}
      <Card>
        <div className="flex items-center justify-between mb-2">
          <div className={`${styles.title} text-sm font-bold`}>학생별 촬영·성적</div>
          {pendingCount > 0 && (
            <Badge tone="info" size="xs">자동 채점 중 {pendingCount}건</Badge>
          )}
        </div>
        <p className={`${styles.description} text-[11px] mb-3`}>
          학생 번호가 없으면 학생을 골라 한 장씩 촬영하거나 사진을 올리세요.
        </p>
        {resultsQ.isLoading || (sessionIds.length > 0 && rosterQ.isLoading) ? (
          <EmptyState scope="panel" tone="loading" title="응시 학생을 불러오는 중…" />
        ) : resultsQ.isError || rosterQ.isError ? (
          <EmptyState
            scope="panel"
            tone="error"
            title="응시 학생과 채점 결과를 불러오지 못했습니다"
            description="학생별로 촬영하려면 목록을 다시 불러오세요. 위에서 파일을 올리면 학생 번호로 자동 연결합니다."
            actions={
              <EmptyActionButton
                variant="secondary"
                onClick={() => {
                  void resultsQ.refetch();
                  if (sessionIds.length > 0) void rosterQ.refetch();
                }}
              >
                다시 시도
              </EmptyActionButton>
            }
          />
        ) : resultRows.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            {resultRows.map((r) => {
              const enrollmentId = getEnrollmentId(r);
              const score = getResultScore(r);
              const maxScore = getResultMaxScore(r);
              const hasSubmission = !!(r.submitted_at || r.submission_id || score != null);
              const isScoring = enrollmentId != null && pendingScoring.has(enrollmentId) && score == null;
              const studentName = r.student_name ?? r.student?.name ?? "학생";
              return (
                <div key={r.id ?? enrollmentId} className={`${styles.resultRow} flex items-center justify-between`}>
                  <div className="flex-1 min-w-0">
                    <div className={styles.resultIdentity}>
                      <StudentNameWithLectureChip
                        name={studentName}
                        profilePhotoUrl={r.profile_photo_url}
                        avatarSize={24}
                        chipSize={16}
                        density="compact"
                        lectures={r.lecture_title ? [{
                          lectureName: r.lecture_title,
                          color: r.lecture_color,
                          chipLabel: r.lecture_chip_label,
                        }] : undefined}
                        className={`${styles.title} text-[13px] font-semibold`}
                      />
                      {(isScoring || hasSubmission) && (
                        <span className={styles.resultStatus}>
                          {score != null ? <Badge tone="success" size="xs"><Check size={9} /> 확정</Badge>
                            : <Badge tone="info" size="xs">{needsReview(r) ? "확인 필요" : "채점 중…"}</Badge>}
                        </span>
                      )}
                    </div>
                    {score != null && <strong className="text-sm">총점 {score}{maxScore != null && ` / ${maxScore}`}</strong>}
                    {r.grading_status === "subjective_pending" && enrollmentId != null
                      ? <button type="button" className={styles.scanButton} onClick={() => setGradeTarget(enrollmentId)}>서술형 입력</button>
                      : score == null && r.submission_id && <button type="button" className={styles.scanButton}
                        onClick={() => setReviewTarget(r.submission_id!)}>답안 확인</button>}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (enrollmentId != null) setUploadTarget(enrollmentId);
                    }}
                    disabled={isScoring || enrollmentId == null}
                    className={`${styles.scanButton} flex items-center gap-1 text-[12px] font-bold cursor-pointer shrink-0`}
                  >
                    <Camera size={ICON.xs} /> 스캔
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState
            scope="panel"
            tone="empty"
            title="응시 학생이 없습니다"
            description="시험을 차시에 연결하고 응시 학생을 선택하면 OMR 스캔 대상이 표시됩니다."
            actions={
              <EmptyActionButton variant="secondary" onClick={() => navigate(-1)}>
                시험으로 돌아가기
              </EmptyActionButton>
            }
          />
        )}
      </Card>

      {gradeTarget != null && <OmrGradeSheetDialog examId={eid} enrollmentId={gradeTarget}
        onClose={() => { setGradeTarget(undefined); void resultsQ.refetch(); }} />}
      {reviewTarget != null && <Suspense fallback={<p role="status">답안지를 여는 중…</p>}>
        <Review open exactInitialSelection examId={eid} examTitle={exam?.title ?? "시험"} initialSubmissionId={reviewTarget}
          onClose={() => { setReviewTarget(undefined); void resultsQ.refetch(); }} />
      </Suspense>}
      {/* Upload modal */}
      <UploadSheet
        open={uploadTarget != null}
        onClose={() => setUploadTarget(null)}
        examId={eid}
        enrollmentId={uploadTarget}
        onSubmitted={(submittedEid) => {
          pendingStartedAtRef.current.set(submittedEid, Date.now());
          setPendingScoring((p) => new Set(p).add(submittedEid));
          // 즉시 1회 갱신 시도
          qc.invalidateQueries({ queryKey: teacherExamsQueryKeys.examResults(eid) });
          qc.invalidateQueries({ queryKey: teacherExamsQueryKeys.omrEnrollmentsForExam(eid) });
        }}
      />
    </div>
  );
}

function UploadSheet({ open, onClose, examId, enrollmentId, onSubmitted }: {
  open: boolean; onClose: () => void; examId: number; enrollmentId: number | null;
  onSubmitted?: (enrollmentId: number) => void;
}) {
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);

  const submitMut = useMutation({
    mutationFn: (file: File) => submitOMR(examId, { enrollment_id: enrollmentId!, file }),
    onSuccess: () => {
      teacherToast.success("스캔이 제출되었습니다. 자동 채점이 진행됩니다 (수 초 ~ 수십 초).");
      if (enrollmentId != null) onSubmitted?.(enrollmentId);
      onClose();
    },
    onError: (e: unknown) => teacherToast.error(getUploadErrorMessage(e)),
  });

  if (!open) return null;

  const pick = (fromCamera: boolean) => {
    const ref = fromCamera ? cameraRef : galleryRef;
    ref.current?.click();
  };

  return (
    <div className={`${styles.sheetBackdrop} fixed inset-0 z-40 flex items-end`} onClick={onClose}>
      <div
        className={`${styles.sheetPanel} w-full rounded-t-2xl`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="text-center mb-4">
          <div className={`${styles.title} text-[16px] font-bold`}>OMR 스캔 업로드</div>
          <div className={`${styles.mutedText} text-[11px] mt-1`}>촬영 또는 갤러리에서 선택</div>
        </div>
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => pick(true)}
            disabled={submitMut.isPending}
            className={`${styles.sheetPrimaryButton} flex items-center justify-center gap-2 text-sm font-bold cursor-pointer`}
          >
            <Camera size={ICON.xs} /> 카메라로 촬영
          </button>
          <button
            type="button"
            onClick={() => pick(false)}
            disabled={submitMut.isPending}
            className={`${styles.sheetSecondaryButton} flex items-center justify-center gap-2 text-sm font-semibold cursor-pointer`}
          >
            <Upload size={ICON.xs} /> 갤러리에서 선택
          </button>
          <button
            type="button"
            onClick={onClose}
            disabled={submitMut.isPending}
            className={`${styles.sheetCancelButton} text-sm font-semibold cursor-pointer`}
          >
            취소
          </button>
        </div>

        {submitMut.isPending && (
          <div className={`${styles.mutedText} text-[12px] text-center mt-3`}>업로드 중…</div>
        )}

        {/* Hidden inputs */}
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className={styles.hiddenInput}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) submitMut.mutate(f); if (cameraRef.current) cameraRef.current.value = ""; }} />
        <input ref={galleryRef} type="file" accept="image/*,application/pdf" className={styles.hiddenInput}
          onChange={(e) => { const f = e.target.files?.[0]; if (f) submitMut.mutate(f); if (galleryRef.current) galleryRef.current.value = ""; }} />
      </div>
    </div>
  );
}

function Fld({ label, value, onChange, min = 0, max }: { label: string; value: number; onChange: (v: number) => void; min?: number; max?: number }) {
  const inputId = useId();
  return (
    <div className="flex-1">
      <label htmlFor={inputId} className={`${styles.mutedText} text-[11px] font-semibold block mb-1`}>{label}</label>
      <input id={inputId} type="number" value={value} min={min} max={max} onChange={(e) => onChange(clampInt(Number(e.target.value) || 0, min, max))}
        className={`${styles.numberInput} w-full text-sm`} />
    </div>
  );
}

function clampInt(value: number, min: number, max = Number.MAX_SAFE_INTEGER): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

function getEnrollmentId(row: TeacherExamResultRow): number | null {
  const raw = row.enrollment ?? row.enrollment_id;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const numeric = Number(raw);
    return Number.isFinite(numeric) ? numeric : null;
  }
  return null;
}

function firstFiniteNumber(...values: Array<number | null | undefined>): number | null {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

function needsReview(row: TeacherExamResultRow): boolean {
  return row.grading_status === "subjective_pending" || ["needs_identification", "failed"].includes(row.submission_status ?? "");
}

function getResultScore(row: TeacherExamResultRow): number | null {
  if (row.is_provisional || needsReview(row)) return null;
  return firstFiniteNumber(row.final_score, row.exam_score, row.total_score);
}

function getResultMaxScore(row: TeacherExamResultRow): number | null {
  return firstFiniteNumber(row.final_max_score, row.exam_max_score, row.max_score);
}

function getUploadErrorMessage(error: unknown): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === "string" ? detail : "업로드에 실패했습니다.";
}
