import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { ChevronLeft, ChevronRight, Download, FileUser, Search } from "lucide-react";

import type {
  SessionScoreMeta,
  SessionScoreRow,
  SessionScoresResponse,
} from "@/shared/api/contracts/sessionScores";
import { fetchAdminStudentGrades } from "@/shared/api/contracts/studentGrades";
import { adminStudentsQueryKeys } from "@admin/domains/students/queryKeys";
import { useProgram } from "@/shared/program";
import { getTenantBranding, getTenantIdFromCode } from "@/shared/tenant";
import { Button, ICON_FOR_BUTTON } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { AdminModal, ModalBody, ModalFooter, ModalHeader } from "@/shared/ui/modal";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import { duplicateStudentNames } from "@/shared/ui/assessment/duplicateStudentNames";
import { listOmrReviewIssuesPage } from "@admin/domains/results/public/omrReview";
import { scoresQueryKeys } from "../api/queryKeys";
import {
  buildStudentScoreReportHtml,
  downloadStudentScoreReportPdf,
  fitReportPages,
  downloadStudentScoreReportsPdf,
  downloadStudentScoreReportsZip,
  getStudentScoreReportPageCount,
  type ReportPrintLayout,
  type StudentScoreReportParams,
  type StudentScoreReportMode,
} from "../utils/studentScoreReportGenerator";
import { resolveStudentScoreReportTheme } from "../utils/studentScoreReportTheme";
import { fetchReportComparison } from "../utils/studentScoreReportComparison";
import { useReportUnits } from "../hooks/useReportUnits";
import { ReportUnitEditor } from "./ReportUnitEditor";
import ReportPrintSettings from "./ReportPrintSettings";
import "./StudentScoreReportModal.css";

type Props = {
  open: boolean;
  onClose: () => void;
  refreshScores: () => Promise<SessionScoresResponse | undefined>;
  rows: SessionScoreRow[];
  meta: SessionScoreMeta;
  sessionTitle: string;
  lectureTitle: string;
  attendanceMap?: Record<number, string>;
  initialEnrollmentId?: number | null;
  initialEnrollmentIds?: number[];
};

const REPORTABLE_ROWS = (rows: SessionScoreRow[]) =>
  rows.filter((row) => (row.exams?.length ?? 0) > 0 || (row.homeworks?.length ?? 0) > 0);

const PAPER_WIDTH = 794;

// Ignore unrelated roster changes and volatile fields such as signed profile URLs.
// React Query shares unchanged subtrees, including the assessment arrays.
function reportChanged(meta: SessionScoreMeta, selected: SessionScoreRow[], latest: SessionScoresResponse) {
  if (meta !== latest.meta) return true;
  const byEnrollment = new Map(latest.rows.map((row) => [row.enrollment_id, row]));
  return selected.some((row) => {
    const next = byEnrollment.get(row.enrollment_id);
    return !next || next.student_id !== row.student_id || next.student_name !== row.student_name
      || next.exams !== row.exams || next.homeworks !== row.homeworks
      || next.exam_total !== row.exam_total || next.homework_total !== row.homework_total
      || next.clinic_required !== row.clinic_required || next.attendance_status !== row.attendance_status;
  });
}

function reportAttendance(row: SessionScoreRow, map?: Record<number, string>) {
  return row.attendance_status === undefined ? map?.[row.enrollment_id] ?? null : row.attendance_status;
}

function normalizeSearch(value: string): string {
  return value.replace(/\s+/g, "").toLocaleLowerCase("ko-KR");
}

export default function StudentScoreReportModal({
  open,
  onClose,
  refreshScores,
  rows,
  meta,
  sessionTitle,
  lectureTitle,
  attendanceMap,
  initialEnrollmentId,
  initialEnrollmentIds,
}: Props) {
  const { program } = useProgram();
  const navigate = useNavigate();
  const { lectureId, sessionId } = useParams<{ lectureId: string; sessionId: string }>();
  const unitSettings = useReportUnits(meta, Number(sessionId));
  const queryClient = useQueryClient();
  const omrExamIds = useMemo(() => meta.exams
    .filter((exam) => exam.grading_mode !== "written")
    .map((exam) => exam.exam_id), [meta.exams]);
  const reportRows = useMemo(() => REPORTABLE_ROWS(rows), [rows]);
  const duplicates = useMemo(() => duplicateStudentNames(reportRows), [reportRows]);
  const displayName = (row: SessionScoreRow) => duplicates.has(row.student_name.trim())
    ? `${row.student_name} · 수강번호 ${row.enrollment_id}`
    : row.student_name;
  // The caller mounts a new modal on every open. Refreshes must never replace a
  // teacher's explicit recipients with the first printable student.
  const [selectedReportEnrollmentIds, setSelectedReportEnrollmentIds] = useState<number[]>(() => {
    if (initialEnrollmentIds?.length) return [...new Set(initialEnrollmentIds)];
    if (initialEnrollmentId != null) return [initialEnrollmentId];
    return reportRows.length ? [reportRows[0].enrollment_id] : [];
  });
  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState<number | null>(() =>
    reportRows.find((row) => selectedReportEnrollmentIds.includes(row.enrollment_id))?.enrollment_id ?? null,
  );
  const [search, setSearch] = useState("");
  const [mode, setMode] = useState<StudentScoreReportMode>("detailed");
  const [showStudentList, setShowStudentList] = useState(selectedReportEnrollmentIds.length > 1);
  const [comments, setComments] = useState<Record<number, string>>({});
  const [editingComment, setEditingComment] = useState(false);
  const [includeComparison, setIncludeComparison] = useState(false);
  const [printLayout, setPrintLayout] = useState<ReportPrintLayout>({});
  const [separateFiles, setSeparateFiles] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState("");
  const [downloadWarning, setDownloadWarning] = useState("");
  const [previewSize, setPreviewSize] = useState({ height: 1123, scale: 1 });
  const studentListId = useId();
  const previewScrollRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<AbortController | null>(null);
  const previewCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!open) return;
    return () => {
      exportRef.current?.abort();
      previewCleanupRef.current?.();
    };
  }, [open]);

  const selectedRow = useMemo(
    () => reportRows.find((row) => row.enrollment_id === selectedEnrollmentId) ?? null,
    [reportRows, selectedEnrollmentId],
  );
  const studentId = Number(selectedRow?.student_id);
  const hasStudentId = Number.isFinite(studentId) && studentId > 0;
  const gradesQuery = useQuery({
    queryKey: adminStudentsQueryKeys.studentGrades(studentId),
    queryFn: () => fetchAdminStudentGrades(studentId),
    enabled: open && hasStudentId,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const comment = selectedRow ? comments[selectedRow.enrollment_id] ?? "" : "";
  const examIds = useMemo(() => meta.exams.map((exam) => exam.exam_id), [meta.exams]);
  const canCompare = Boolean(meta.lecture_id && meta.lecture_id === Number(lectureId) && Number(sessionId) > 0 && examIds.length);
  const compare = includeComparison && canCompare;
  const comparisonQuery = useQuery({
    queryKey: scoresQueryKeys.studentScoreReportComparison(program?.tenantCode ?? "", Number(sessionId), Number(lectureId), examIds),
    queryFn: () => fetchReportComparison(Number(sessionId), Number(lectureId), examIds),
    enabled: open && compare,
    staleTime: 0,
    retry: false,
    gcTime: 0,
  });
  const comparisons = compare && comparisonQuery.isSuccess && !comparisonQuery.isFetching ? comparisonQuery.data : undefined;
  const previewGrades = gradesQuery.isError ? null : gradesQuery.data ?? null;

  const filteredRows = useMemo(() => {
    const query = normalizeSearch(search);
    if (!query) return reportRows;
    return reportRows.filter((row) => normalizeSearch(row.student_name).includes(query));
  }, [reportRows, search]);
  const selectedReportSet = useMemo(
    () => new Set(selectedReportEnrollmentIds),
    [selectedReportEnrollmentIds],
  );
  const selectedReportRows = useMemo(
    () => reportRows.filter((row) => selectedReportSet.has(row.enrollment_id)),
    [reportRows, selectedReportSet],
  );
  const unavailableCount = selectedReportEnrollmentIds.length - selectedReportRows.length;
  const searching = Boolean(normalizeSearch(search));
  const hiddenCount = searching
    ? selectedReportRows.length - filteredRows.filter(row => selectedReportSet.has(row.enrollment_id)).length
    : 0;
  const selectedOmrIds = useMemo(() => selectedReportRows.map((row) => row.enrollment_id).sort((a, b) => a - b), [selectedReportRows]);
  const omrPreflight = useQuery({
    queryKey: scoresQueryKeys.studentScoreReportOmrPreflight(omrExamIds, selectedOmrIds),
    queryFn: async () => {
      const checks = [];
      for (const examId of omrExamIds) {
        for (let index = 0; index < selectedOmrIds.length; index += 500) {
          const enrollmentIds = selectedOmrIds.slice(index, index + 500);
          const page = await listOmrReviewIssuesPage(examId, {
            enrollmentIds,
            includeUnbound: index === 0,
          });
          checks.push({ examId, page });
        }
      }
      return checks;
    },
    enabled: open && omrExamIds.length > 0 && selectedOmrIds.length > 0,
    staleTime: 0,
    refetchOnMount: "always",
  });
  const omrCheckFailed = omrExamIds.length > 0 && selectedOmrIds.length > 0 && omrPreflight.isError;
  const omrCheckBusy = omrExamIds.length > 0 && selectedOmrIds.length > 0 && omrPreflight.isFetching;
  const omrIssuesTotal = (omrPreflight.data ?? []).reduce((count, { page }) => count + page.total, 0);
  const omrIssues = (omrPreflight.data ?? []).flatMap(({ examId, page }) => page.items.map((row) => ({ examId, row })));

  const selectedIndex = selectedRow
    ? filteredRows.findIndex((row) => row.enrollment_id === selectedRow.enrollment_id)
    : -1;
  const tenantName = program?.display_name?.trim() || "Academy";
  const tenantCode = program?.tenantCode?.trim() || "";
  const tenantId = getTenantIdFromCode(tenantCode);
  const staticBranding = tenantId ? getTenantBranding(tenantId) : null;
  const tenantLogoUrl = program?.ui_config?.logo_url?.trim() || staticBranding?.logoUrl?.trim() || "";
  const primaryColor = program?.ui_config?.primary_color?.trim() || "";
  const reportTheme = useMemo(() => resolveStudentScoreReportTheme({
    tenantCode,
    primaryColor,
    logoUrl: tenantLogoUrl,
  }), [primaryColor, tenantCode, tenantLogoUrl]);
  const reportParams = useMemo(() => selectedRow ? ({
    row: selectedRow,
    teacherComment: comment,
    printLayout,
    units: unitSettings.units,
    comparisons,
    meta,
    grades: previewGrades,
    sessionTitle,
    lectureTitle,
    attendanceStatus: reportAttendance(selectedRow, attendanceMap),
    tenantName,
    tenantCode,
    tenantLogoUrl,
    primaryColor,
    mode,
  }) : null, [
    selectedRow,
    printLayout,
    comment,
    unitSettings.units,
    comparisons,
    meta,
    previewGrades,
    sessionTitle,
    lectureTitle,
    attendanceMap,
    tenantName,
    tenantCode,
    tenantLogoUrl,
    primaryColor,
    mode,
  ]);
  const detailedPageCount = useMemo(
    () => reportParams
      ? getStudentScoreReportPageCount({ ...reportParams, mode: "detailed" })
      : 2,
    [reportParams],
  );
  const workspaceStyle = {
    "--score-report-brand": reportTheme.primary,
    "--score-report-on-brand": reportTheme.onPrimary,
    "--score-report-paper-width": `${PAPER_WIDTH}px`,
    "--score-report-preview-height": `${previewSize.height}px`,
    "--score-report-preview-scale": previewSize.scale,
  } as CSSProperties;
  const reportHtml = useMemo(
    () => reportParams ? buildStudentScoreReportHtml(reportParams) : "",
    [reportParams],
  );

  const previewStudent = (enrollmentId: number) => {
    if (enrollmentId !== selectedRow?.enrollment_id) previewScrollRef.current?.scrollTo(0, 0);
    setSelectedEnrollmentId(enrollmentId);
  };

  const changeMode = (nextMode: StudentScoreReportMode) => {
    if (nextMode !== mode) previewScrollRef.current?.scrollTo(0, 0);
    setMode(nextMode);
  };

  const handleMove = (direction: -1 | 1) => {
    const next = filteredRows[selectedIndex + direction];
    if (next) previewStudent(next.enrollment_id);
  };

  const toggleReportSelection = (enrollmentId: number) => {
    if (!selectedRow) previewStudent(enrollmentId);
    setSelectedReportEnrollmentIds((current) =>
      current.includes(enrollmentId)
        ? current.filter((id) => id !== enrollmentId)
        : [...current, enrollmentId],
    );
  };

  const selectReports = (targets: SessionScoreRow[]) => {
    if (!targets.length) return;
    if (!targets.some(row => row.enrollment_id === selectedEnrollmentId)) previewStudent(targets[0].enrollment_id);
    setSelectedReportEnrollmentIds(targets.map((row) => row.enrollment_id));
  };

  const clearReportSelection = () => {
    setSelectedReportEnrollmentIds([]);
  };

  const handlePreviewLoad = (iframe: HTMLIFrameElement) => {
    previewCleanupRef.current?.();
    const doc = iframe.contentDocument;
    const paper = iframe.parentElement;
    const scrollRegion = paper?.parentElement;
    if (!doc?.body || !paper || !scrollRegion || !doc.querySelector(".student-report-page")) return;
    doc.documentElement.style.overflow = "hidden";

    const updatePreviewSize = () => {
      fitReportPages(doc);
      const height = Math.ceil(doc.body.getBoundingClientRect().height);
      const scale = Math.min(1, paper.clientWidth / PAPER_WIDTH);
      if (height > 0 && scale > 0) {
        setPreviewSize((current) => current.height === height && current.scale === scale ? current : { height, scale });
      }
    };

    updatePreviewSize();
    let resizeFrame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(updatePreviewSize);
    });
    observer.observe(doc.body);
    observer.observe(scrollRegion);
    previewCleanupRef.current = () => {
      observer.disconnect();
      cancelAnimationFrame(resizeFrame);
    };
  };

  const cancelExport = () => {
    exportRef.current?.abort();
    exportRef.current = null;
    setDownloading(false);
    setDownloadProgress("");
  };

  const closeReport = () => {
    cancelExport();
    onClose();
  };

  const handleDownload = async () => {
    if (exportRef.current || unavailableCount > 0) return;
    if (selectedReportRows.length === 0) {
      feedback.info("PDF로 만들 학생을 한 명 이상 선택해 주세요.");
      return;
    }
    const controller = new AbortController();
    exportRef.current = controller;
    const { signal } = controller;
    const options = {
      signal,
      onRendering: (current: number) => setDownloadProgress(`${current}/${selectedReportRows.length}명 PDF 생성 중…`),
    };
    setDownloadWarning("");
    setDownloading(true);
    try {
      const freshOmr = omrExamIds.length > 0 ? await omrPreflight.refetch() : null;
      signal.throwIfAborted();
      if (freshOmr?.isError || freshOmr?.data?.some(({ page }) => page.total > 0)) {
        feedback.warning("성적표를 만들기 전에 OMR 인식·학생 연결 문제를 확인해 주세요.");
        return;
      }
      const freshComparison = compare ? await comparisonQuery.refetch() : null;
      signal.throwIfAborted();
      if (freshComparison?.isError) {
        feedback.warning("반 비교를 다시 불러오거나 선택을 해제해 주세요.");
        return;
      }
      const paramsList: StudentScoreReportParams[] = [];
      for (let index = 0; index < selectedReportRows.length; index += 1) {
        const row = selectedReportRows[index];
        setDownloadProgress(`${index + 1}/${selectedReportRows.length}명 성적 확인 중…`);
        const rowStudentId = Number(row.student_id);
        const grades = Number.isFinite(rowStudentId) && rowStudentId > 0
          ? await queryClient.fetchQuery({
              queryKey: adminStudentsQueryKeys.studentGrades(rowStudentId),
              queryFn: () => fetchAdminStudentGrades(rowStudentId),
              staleTime: 0,
            })
          : null;
        signal.throwIfAborted();
        paramsList.push({
          row,
          teacherComment: comments[row.enrollment_id],
          printLayout,
          units: unitSettings.units,
          comparisons: freshComparison?.data,
          meta,
          grades,
          sessionTitle,
          lectureTitle,
          attendanceStatus: reportAttendance(row, attendanceMap),
          tenantName,
          tenantCode,
          tenantLogoUrl,
          primaryColor,
          mode,
        });
      }
      const latest = await refreshScores();
      signal.throwIfAborted();
      if (!latest) {
        setDownloadWarning("최신 성적을 확인하지 못했습니다. 연결을 확인한 뒤 다시 다운로드해 주세요.");
        return;
      }
      if (reportChanged(meta, selectedReportRows, latest)) {
        setDownloadWarning("성적이나 배정이 변경되었습니다. 새 미리보기를 확인한 뒤 다시 다운로드해 주세요.");
        return;
      }
      if (paramsList.length === 1) {
        await downloadStudentScoreReportPdf(paramsList[0], options);
        feedback.success(`${paramsList[0].row.student_name} 학생의 개인 성적표를 다운로드했습니다.`);
      } else if (separateFiles) {
        await downloadStudentScoreReportsZip(paramsList, options);
        feedback.success(`${paramsList.length}명의 성적표를 학생별 PDF로 압축해 다운로드했습니다.`);
      } else {
        await downloadStudentScoreReportsPdf(paramsList, options);
        feedback.success(`${paramsList.length}명의 개인 성적표를 한 PDF로 다운로드했습니다.`);
      }
    } catch (error: unknown) {
      if (!signal.aborted) feedback.error(error instanceof Error ? error.message : "개인 성적표 PDF 생성에 실패했습니다.");
    } finally {
      if (exportRef.current === controller) {
        exportRef.current = null;
        setDownloading(false);
        setDownloadProgress("");
      }
    }
  };

  return (
    <AdminModal
      open={open}
      onClose={closeReport}
      type="inspect"
      width="min(1200px, calc(100vw - 16px))"
      className="student-score-report-modal"
      noMinimize
    >
      <ModalHeader
        type="inspect"
        title={(
          <span className="student-score-report-modal__title">
            <FileUser size={20} aria-hidden />
            개인 성적표
          </span>
        )}
        noIcon
      />
      <ModalBody>
        {unitSettings.editor && <ReportUnitEditor key={unitSettings.editor.identity} {...unitSettings.editor} />}
        {(omrCheckBusy || omrCheckFailed || omrIssuesTotal > 0) && (
          <div role={omrCheckFailed || omrIssuesTotal > 0 ? "alert" : "status"} className="mb-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
            {omrCheckBusy ? "출력 전 OMR 검토 상태를 확인하는 중…" : omrCheckFailed ? (
              <>
                <strong>OMR 검토 현황을 불러오지 못했습니다.</strong>
                <Button type="button" intent="secondary" size="sm" onClick={() => void omrPreflight.refetch()}>다시 확인</Button>
              </>
            ) : (
              <>
                <strong>OMR {omrIssuesTotal}건을 먼저 확인해 주세요.</strong>
                <p className="mt-1">{omrIssues.slice(0, 4).map(({ examId, row }) => `${meta.exams.find((exam) => exam.exam_id === examId)?.title ?? "시험"}: ${row.student_name || `미식별 스캔 #${row.id}`}`).join(", ")}{omrIssuesTotal > 4 ? ` 외 ${omrIssuesTotal - 4}건` : ""} · 학생 식별 또는 답안 판독이 완료되면 성적표를 만들 수 있습니다.</p>
                <Button type="button" intent="secondary" size="sm" onClick={() => {
                  const first = omrIssues[0];
                  if (first && lectureId && sessionId) {
                    closeReport();
                    navigate(`/workspace/lectures/${lectureId}/sessions/${sessionId}/exams?examId=${first.examId}&examTab=results&reviewOmr=1&reviewSubmissionId=${first.row.id}`);
                  }
                }}>시험 OMR 검토로 이동</Button>
              </>
            )}
          </div>
        )}
        <div className={`student-score-report-workspace${showStudentList ? " is-student-list-open" : ""}`} style={workspaceStyle}>
          <div className="student-score-report-preview__toolbar">
            <div className="student-score-report-preview__controls">
              <div className="student-score-report-preview__student-actions">
                <label className="student-score-report-student">
                  <span>{showStudentList || selectedReportRows.length > 1 ? "미리볼 학생" : "학생"}</span>
                  <select
                    value={selectedRow?.enrollment_id ?? ""}
                    disabled={reportRows.length === 0 || downloading}
                    onChange={(event) => {
                      const enrollmentId = Number(event.target.value);
                      previewStudent(enrollmentId);
                      if (!showStudentList && selectedReportEnrollmentIds.length <= 1) {
                        setSelectedReportEnrollmentIds([enrollmentId]);
                      }
                    }}
                    aria-label="성적표 학생 선택"
                  >
                    {!selectedRow && <option value="" disabled>학생 선택</option>}
                    {reportRows.map((row) => (
                      <option key={row.enrollment_id} value={row.enrollment_id}>{displayName(row)}</option>
                    ))}
                  </select>
                </label>
                {reportRows.length > 1 && (
                  <Button
                    type="button"
                    intent="secondary"
                    size="sm"
                    disabled={downloading}
                    aria-expanded={showStudentList}
                    aria-controls={showStudentList ? studentListId : undefined}
                    onClick={() => setShowStudentList((current) => !current)}
                  >
                    {showStudentList ? "학생 목록 닫기" : `여러 명 출력${selectedReportRows.length > 1 ? ` · ${selectedReportRows.length}명` : ""}`}
                  </Button>
                )}
              </div>
              <div className="student-score-report-mode" role="group" aria-label="성적표 분량">
                <button
                  type="button"
                  className={mode === "summary" ? "is-active" : ""}
                  disabled={downloading}
                  aria-pressed={mode === "summary"}
                  onClick={() => changeMode("summary")}
                >
                  요약 1쪽
                </button>
                <button
                  type="button"
                  className={mode === "detailed" ? "is-active" : ""}
                  disabled={downloading}
                  aria-pressed={mode === "detailed"}
                  onClick={() => changeMode("detailed")}
                >
                  상세 {detailedPageCount}쪽
                </button>
              </div>
              {selectedRow && (
                <Button
                  type="button"
                  intent="secondary"
                  size="sm"
                  disabled={downloading}
                  aria-expanded={editingComment}
                  onClick={() => setEditingComment((value) => !value)}
                >
                  {editingComment ? "총평 접기" : comment.trim() ? "총평 수정" : "총평 쓰기"}
                </Button>
              )}
              {unitSettings.available && (
                <Button type="button" size="sm" intent="secondary" disabled={downloading} onClick={unitSettings.edit}>
                  {unitSettings.configured ? "단원 수정" : "단원 설정"}
                </Button>
              )}
              {selectedReportRows.length > 1 && (
                <label className="student-score-report-compare">
                  <input type="checkbox" checked={separateFiles} disabled={downloading}
                    onChange={(event) => setSeparateFiles(event.target.checked)} />
                  학생별 PDF로 분리 (ZIP)
                </label>
              )}
              {canCompare && (
                <label className="student-score-report-compare">
                  <input type="checkbox" checked={includeComparison} disabled={downloading}
                    onChange={(event) => setIncludeComparison(event.target.checked)} />
                  반 비교
                </label>
              )}
            </div>
            <div className="student-score-report-preview__status">
              <div className="student-score-report-data-state" role="status" aria-live="polite">
                {!selectedRow ? "미리볼 학생을 선택해 주세요." : gradesQuery.isFetching
                  ? "누적 성적 불러오는 중…"
                  : gradesQuery.isError
                    ? "누적 성적 조회 실패 · 현재 차시만 미리보기"
                    : !hasStudentId
                      ? "누적 성적 연결 정보가 없어 현재 차시만 표시합니다."
                      : "현재 저장된 성적 기준"}
              </div>
              {gradesQuery.isError && !gradesQuery.isFetching && (
                <Button type="button" intent="secondary" size="sm" onClick={() => void gradesQuery.refetch()}>다시 불러오기</Button>
              )}
            </div>
            <ReportPrintSettings value={printLayout} disabled={downloading} onChange={setPrintLayout} />
            {downloadWarning && <div className="student-score-report-option" role="alert">{downloadWarning}</div>}
            {unitSettings.warning && <div className="student-score-report-option" role="alert">{unitSettings.warning}</div>}
            {selectedRow && selectedReportRows.length > 0 && !selectedReportSet.has(selectedRow.enrollment_id) && (
              <div className="student-score-report-option" role="status">
                {displayName(selectedRow)} 학생은 출력 대상에서 제외되어 있습니다. 출력 대상은 {selectedReportRows.length === 1
                  ? displayName(selectedReportRows[0]) : `체크한 ${selectedReportRows.length}명`}입니다.
              </div>
            )}
            {unavailableCount > 0 && (
              <div className="student-score-report-option" role="alert">
                선택한 학생 중 {unavailableCount}명은 이 차시에 배정된 평가가 없습니다. 출력할 학생을 다시 선택해 주세요.
                {reportRows.length > 0 && (
                  <Button type="button" intent="secondary" size="sm" onClick={() => {
                    clearReportSelection();
                    setShowStudentList(true);
                  }}>출력 대상 다시 선택</Button>
                )}
              </div>
            )}
            {selectedReportRows.length > 1 && separateFiles && (
              <div className="student-score-report-option" role="status">
                압축을 푼 뒤 학생 이름과 성적표를 확인하고 해당 학생의 PDF만 전달하세요.
              </div>
            )}
            {compare && (
              <div className="student-score-report-option" role={comparisonQuery.isError ? "alert" : "status"}>
                {comparisonQuery.isFetching ? "공개된 반 성적을 불러오는 중…" : comparisonQuery.isError ? (
                  <>
                    반 비교 조회에 실패했습니다. 다시 시도하거나 반 비교를 해제해 주세요.
                    <Button type="button" intent="secondary" size="sm" onClick={() => void comparisonQuery.refetch()}>비교 다시 불러오기</Button>
                  </>
                ) : comparisons && Object.keys(comparisons).length
                  ? "공개된 시험의 반 평균과 문항별 정답률을 표시합니다. 인원 공개 시 확인된 석차와 분포도 표시합니다."
                  : "비교할 시험이 없습니다. 시험 결과와 석차가 공개되고 2명 이상 채점된 시험만 표시합니다."}
              </div>
            )}
            {editingComment && selectedRow && (
              <label className="student-score-report-option">
                <span><strong>{selectedRow.student_name} 선생님 총평</strong> · 이번 PDF에만 반영되며 창을 닫으면 지워집니다. {comment.length}/140</span>
                <textarea
                  aria-label={`${selectedRow.student_name} 선생님 총평`}
                  value={comment}
                  maxLength={140}
                  rows={2}
                  disabled={downloading}
                  onChange={(event) => {
                    const value = event.target.value;
                    setComments((current) => ({ ...current, [selectedRow.enrollment_id]: value }));
                  }}
                />
              </label>
            )}
          </div>

          {showStudentList && <aside id={studentListId} className="student-score-report-students" aria-label="출력할 학생">
            <div className="student-score-report-students__header">
              <div>
                <strong>출력할 학생</strong>
                <span>{selectedReportRows.length}/{reportRows.length}명</span>
              </div>
              <div className="student-score-report-students__nav">
                <button
                  type="button"
                  aria-label="이전 학생"
                  onClick={() => handleMove(-1)}
                  disabled={downloading || selectedIndex <= 0}
                >
                  <ChevronLeft size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label="다음 학생"
                  onClick={() => handleMove(1)}
                  disabled={downloading || selectedIndex >= filteredRows.length - 1}
                >
                  <ChevronRight size={16} aria-hidden />
                </button>
              </div>
            </div>
            <label className="student-score-report-students__search">
              <Search size={15} aria-hidden />
              <input
                type="search"
                disabled={downloading}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="학생 이름 검색"
                aria-label="성적표 학생 검색"
              />
            </label>
            <p className="student-score-report-students__hint" aria-live="polite">
              {hiddenCount > 0 ? `검색 결과 밖의 ${hiddenCount}명도 출력 대상입니다.` : "체크한 학생만 PDF에 포함됩니다. 이름을 누르면 미리봅니다."}
            </p>
            <div className="student-score-report-students__selection-actions">
              {searching && <button type="button" className="select-matches" disabled={downloading || !filteredRows.length} onClick={() => selectReports(filteredRows)}>
                검색 결과 {filteredRows.length}명만 선택
              </button>}
              <button type="button" disabled={downloading || !reportRows.length} onClick={() => selectReports(reportRows)}>
                {searching ? `전체 ${reportRows.length}명 선택` : "전체 선택"}
              </button>
              <button type="button" disabled={downloading} onClick={clearReportSelection}>선택 해제</button>
            </div>
            <div className="student-score-report-students__list">
              {filteredRows.map((row) => {
                const previewSelected = row.enrollment_id === selectedRow?.enrollment_id;
                const reportSelected = selectedReportSet.has(row.enrollment_id);
                return (
                  <div
                    key={row.enrollment_id}
                    className={`student-score-report-students__row ${previewSelected ? "is-previewed" : ""}`}
                  >
                    <label className="student-score-report-students__check">
                      <input
                        type="checkbox"
                        disabled={downloading}
                        checked={reportSelected}
                        aria-label={`${displayName(row)} 성적표 출력 선택`}
                        onChange={() => toggleReportSelection(row.enrollment_id)}
                      />
                    </label>
                    <button
                      type="button"
                      className={previewSelected ? "is-selected" : ""}
                      disabled={downloading}
                      aria-pressed={previewSelected}
                      onClick={() => previewStudent(row.enrollment_id)}
                    >
                      <StudentNameWithLectureChip
                        name={displayName(row)}
                        profilePhotoUrl={row.profile_photo_url}
                        avatarSize={28}
                        lectures={[{
                          lectureName: row.lecture_title || lectureTitle,
                          color: row.lecture_color,
                          chipLabel: row.lecture_chip_label,
                        }]}
                        maxLectureChips={1}
                        density="compact"
                      />
                      {previewSelected && <span className="student-score-report-students__preview-label">미리보는 중</span>}
                    </button>
                  </div>
                );
              })}
              {filteredRows.length === 0 && (
                <p className="student-score-report-students__empty">검색 결과가 없습니다.</p>
              )}
            </div>
          </aside>}
          {selectedRow ? (
            <div
              ref={previewScrollRef}
              className="student-score-report-preview__scroll"
              role="region"
              aria-label="성적표 미리보기"
              tabIndex={0}
            >
              <div className="student-score-report-preview__paper">
                <iframe
                  title={`${selectedRow.student_name} 개인 성적표 미리보기`}
                  srcDoc={reportHtml}
                  className="student-score-report-preview__iframe"
                  onLoad={(event) => handlePreviewLoad(event.currentTarget)}
                />
              </div>
            </div>
          ) : (
            <div className="student-score-report-preview__empty">
              {reportRows.length ? "학생을 선택하면 성적표를 미리 볼 수 있습니다." : "이번 차시에 시험이나 과제를 배정한 뒤 성적표를 열어 주세요."}
            </div>
          )}
        </div>
      </ModalBody>
      <ModalFooter
        left={(
          <span className="student-score-report-modal__footnote">
            {selectedReportRows.length > 0
              ? `${selectedReportRows.length === 1 ? displayName(selectedReportRows[0]) : `${selectedReportRows.length}명`} 출력 · ${mode === "detailed" ? "상세" : "요약"}`
              : "출력할 학생을 선택해 주세요"}
          </span>
        )}
        right={(
          <>
            <Button intent="secondary" size="sm" onClick={downloading ? cancelExport : closeReport}>
              {downloading ? "생성 취소" : "닫기"}
            </Button>
            <Button
              intent="primary"
              size="sm"
              leftIcon={<Download size={ICON_FOR_BUTTON.sm} aria-hidden />}
              disabled={unavailableCount > 0 || selectedReportRows.length === 0 || downloading || (compare && !comparisons) || omrCheckBusy || omrCheckFailed || omrIssuesTotal > 0}
              onClick={() => { void handleDownload(); }}
            >
              {downloading
                ? downloadProgress || "성적 확인 중…"
                : selectedReportRows.length > 1
                  ? `${selectedReportRows.length}명 성적표 ${separateFiles ? "ZIP" : "PDF"} 다운로드`
                  : "개인 성적표 PDF 다운로드"}
            </Button>
          </>
        )}
      />
    </AdminModal>
  );
}
