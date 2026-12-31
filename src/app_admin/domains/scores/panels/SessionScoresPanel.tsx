// PATH: src/app_admin/domains/scores/panels/SessionScoresPanel.tsx
// 성적 테이블 — 엑셀형 키보드 이동 (Tab/화살표), 자동 저장과 실행 취소

import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useState, useCallback, useRef, forwardRef, useImperativeHandle } from "react";
import { useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import {
  fetchSessionScores,
  saveScoreTotalConfig,
  type SessionScoreRow,
  type SessionScoreMeta,
  type SessionScoresExamReviewFilter,
  type SessionScoresSummaryColumnMode,
  type ScoreTotalColumnKind,
} from "../api/sessionScores";
import { scoresQueryKeys } from "../api/queryKeys";
import { fetchAttendance } from "@/shared/api/contracts/attendance";

import ScoresTable, {
  type ScoreFlushResult,
  type ScoresTableHandle,
} from "../components/ScoresTable";
import StudentResultDrawer, { type AnswerEditController } from "@admin/domains/results/components/StudentResultDrawer";
import { getApiErrorStatus, isApiError } from "@/shared/api/axios";
import { Button, EmptyState } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback/feedback";
import { useSecessionConfirm } from "@/shared/ui/attendance/useSecessionConfirm";
import type { ExamHeaderAction } from "../components/ExamHeaderActionMenu";
import {
  matchesSessionRowExamReviewFilter,
  matchesSessionScoreStudentSearch,
} from "@/shared/scoring/sessionScoreRows";
import { activeScoreCellKey, type ScoreActiveCell, type ScoreActiveEditor } from "../api/scoreDraft";

const StudentScoresDrawer = lazy(() => import("../components/StudentScoresDrawer"));
const AssessmentTotalsModal = lazy(() => import("../components/AssessmentTotalsModal"));

type Props = {
  sessionId: number;
  lectureId?: number;
  search?: string;
  isEditMode?: boolean;
  schedule?: string;
  onRequestAnswerEdit?: () => Promise<boolean>;
  onSaveDrawerHomeworkScore?: import("../api/patchHomeworkQuick").SaveDrawerHomeworkScore;
  /** 수정 중 알림톡 등 저장된 점수 소비 액션을 잠시 막는 상태 */
  hasUnsavedChanges?: boolean;
  /** 판정·비고는 점수 수정 모드가 아니라 실제 저장/복구 대기 중에만 차단한다. */
  hasPendingScoreChanges?: boolean;
  assessmentDeleteLocked?: boolean;
  examEditTotal?: boolean;
  examEditObjective?: boolean;
  examEditSubjective?: boolean;
  homeworkEdit?: boolean;
  /** 읽기 모드 시험 표시: 합산(한 칸) | 객관식+주관식(두 칸) */
  scoreDisplayMode?: "total" | "breakdown";
  /** 점수 표시 형식: raw(원점수) | fraction(50/100) */
  scoreFormat?: "raw" | "fraction";
  /** 뷰 필터: 시험만/과제만/전체 */
  viewFilter?: "all" | "exam" | "homework";
  /** 마지막 요약 열: 전체 상태 판정 | 시험 오답 확인 상태 */
  summaryColumnMode?: SessionScoresSummaryColumnMode;
  hiddenTotalColumns: Readonly<Record<ScoreTotalColumnKind, boolean>>;
  onHideTotalColumn: (kind: ScoreTotalColumnKind) => void;
  /** 테스트 오답 확인 모드의 학생 행 필터 */
  examReviewFilter?: SessionScoresExamReviewFilter;
  selectedEnrollmentIds?: number[];
  onSelectionChange?: (enrollmentIds: number[], reason?: "roster") => void;
  onPendingChange?: () => void;
  activeEditors?: ScoreActiveEditor[];
  onClaimOwnCell?: (cell: ScoreActiveCell) => Promise<boolean>;
  onActiveCellChange?: (cell: ScoreActiveCell | null) => void;
  onOpenExamGrading?: (
    examId: number,
    examTitle: string,
    gradingMode: "choice" | "written" | "mixed",
    manualGradingMethod: "correctness" | "score",
    action: ExamHeaderAction,
  ) => void;
};

export type SessionScoresPanelHandle = {
  flushAnswerChanges?: () => Promise<void>;
  hasPendingAnswerChanges?: () => boolean;
  /** 대기 중인 점수 변경을 실제 성적 API에 반영 */
  flushPendingChanges: () => Promise<ScoreFlushResult>;
  /** 자동 저장용: 현재 pending 스냅샷 */
  getPendingSnapshot: () => import("../api/scoreDraft").PendingChange[];
  /** 드래프트 복원 시 호출 */
  applyDraftPatch: (changes: import("../api/scoreDraft").PendingChange[]) => boolean;
  commitActiveCell: () => boolean;
  undoLastChange: () => boolean;
  redoLastChange: () => boolean;
  hasUncommittedActiveCell: () => boolean;
};

type ScoreCellRef =
  | { type: "exam"; examId: number; sub: "total" }
  | { type: "exam"; examId: number; sub: "objective" }
  | { type: "exam"; examId: number; sub: "item"; questionId: number }
  | { type: "exam"; examId: number; sub: "subjective" }
  | { type: "homework"; homeworkId: number };

const EMPTY_EXAM_COLS: SessionScoreMeta["exams"] = [];
const EMPTY_HOMEWORK_COLS: SessionScoreMeta["homeworks"] = [];

type FocusScoreCell = {
  enrollmentId: number;
} & ScoreCellRef;

export default forwardRef<SessionScoresPanelHandle, Props>(function SessionScoresPanel({
  sessionId,
  lectureId,
  search = "",
  isEditMode = false,
  schedule,
  onRequestAnswerEdit,
  onSaveDrawerHomeworkScore,
  hasUnsavedChanges = false,
  hasPendingScoreChanges = hasUnsavedChanges,
  assessmentDeleteLocked = false,
  examEditTotal = false,
  examEditObjective = false,
  examEditSubjective = false,
  homeworkEdit = false,
  scoreDisplayMode = "total",
  scoreFormat = "raw",
  viewFilter = "all",
  summaryColumnMode = "verdict",
  hiddenTotalColumns,
  onHideTotalColumn,
  examReviewFilter = "all",
  selectedEnrollmentIds = [],
  onSelectionChange,
  onPendingChange,
  activeEditors = [],
  onClaimOwnCell,
  onActiveCellChange,
  onOpenExamGrading,
}, ref) {
  const { prepareStatusChange, secessionDialog } = useSecessionConfirm();
  /**
   * Direct DOM focus/save handle. React callback ref의 null 해제를 무시해 마지막 handle을
   * 보존한다. 탭 이동으로 unmount된 뒤에도 이미 캡처된 autosave가 pending PATCH를
   * 끝낼 수 있어야 한다.
   */
  const tableRef = useRef<ScoresTableHandle>(null);
  const answerEditRef = useRef<AnswerEditController | null>(null);
  const setTableHandle = useCallback((handle: ScoresTableHandle | null) => {
    if (handle != null) tableRef.current = handle;
  }, []);
  const qc = useQueryClient();
  const [totalsEditor, setTotalsEditor] = useState<{ sessionId: number; meta: SessionScoreMeta } | null>(null);
  /** 읽기 모드 — 학생 상세 드로어 (이름 클릭) */
  const [drawerEnrollmentId, setDrawerEnrollmentId] = useState<number | null>(null);
  /** 답안 상세 드로어 (StudentScoresDrawer → 답안 상세 보기) */
  const [answerDetail, setAnswerDetail] = useState<{ examId: number; enrollmentId: number; examTitle: string } | null>(null);
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: scoresQueryKeys.sessionScoresScope(sessionId, schedule),
    queryFn: () => fetchSessionScores(sessionId, schedule),
    enabled: Number.isFinite(sessionId) && sessionId > 0,
    refetchInterval: isEditMode ? 1_500 : false,
    refetchIntervalInBackground: false,
  });

  const allRows = useMemo<SessionScoreRow[]>(() => {
    // 차시 수강생 원장은 그대로 표시한다. 모든 평가가 미배정인 행도 숨기지 않아야
    // 표의 미배정 셀과 상단 복구 동선으로 원인을 확인하고 바로 배정할 수 있다.
    return data?.rows ?? [];
  }, [data]);
  const meta: SessionScoreMeta | null = data?.meta ?? null;
  const [reviewParams] = useSearchParams();
  const reviewExam = Number(reviewParams.get("reviewExam"));
  const reviewEnrollment = Number(reviewParams.get("reviewEnrollment"));
  const openedReview = useRef("");
  useEffect(() => {
    const key = `${sessionId}:${reviewExam}:${reviewEnrollment}`;
    if (!reviewExam || !reviewEnrollment || openedReview.current === key) return;
    const target = data?.rows.find(row => row.enrollment_id === reviewEnrollment && row.exams.some(e => e.exam_id === reviewExam));
    const exam = data?.meta?.exams?.find(e => e.exam_id === reviewExam);
    if (target && exam) {
      openedReview.current = key;
      setDrawerEnrollmentId(target.enrollment_id);
      setAnswerDetail({ examId: reviewExam, enrollmentId: target.enrollment_id, examTitle: exam.title });
    }
  }, [data, reviewExam, reviewEnrollment, sessionId]);
  const openTotals = () => { if (meta) setTotalsEditor({ sessionId, meta }); };
  const attendancePageSize = allRows.length > 50 ? Math.min(allRows.length, 500) : undefined;
  const { data: attendanceList } = useQuery({
    queryKey: scoresQueryKeys.attendanceScope(sessionId, attendancePageSize, schedule),
    queryFn: () => fetchAttendance(
      sessionId,
      { page_size: attendancePageSize, schedule },
    ),
    enabled: Number.isFinite(sessionId) && sessionId > 0 && allRows.length > 0,
  });

  /** 2026-05-13 학원장 결정: 컬럼 순서 변경 = 드래그앤드롭으로 전환.
   *  기존 ◀▶ 버튼 + direction("up"|"down") 시그니처 → fromId→toId 스왑 시그니처. */
  const handleReorderSwap = useCallback(async (type: "exam" | "homework", fromId: number, toId: number) => {
    if (!meta || fromId === toId) return;
    const config = meta.total_config ?? {
      version: 0, exam_ids: meta.exams.map(e => e.exam_id),
      homework_ids: meta.homeworks.filter(h => h.grading_mode !== "COMPLETION").map(h => h.homework_id),
    };
    const ids = type === "exam" ? meta.exams.map(e => e.exam_id) : meta.homeworks.map(h => h.homework_id);
    const fromIdx = ids.indexOf(fromId);
    const toIdx = ids.indexOf(toId);
    if (fromIdx < 0 || toIdx < 0) return;
    const order = [...ids];
    const [moved] = order.splice(fromIdx, 1);
    order.splice(toIdx, 0, moved);
    // Reordering is presentation only. Only the totals editor changes membership.
    try {
      await saveScoreTotalConfig(sessionId, {
        ...config,
        exam_order: type === "exam" ? order : meta.exams.map(e => e.exam_id),
        homework_order: type === "homework" ? order : meta.homeworks.map(h => h.homework_id),
      });
      void qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScores(sessionId) });
    } catch (cause) {
      if ((cause as { response?: { status?: number } }).response?.status === 409) {
        await qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScores(sessionId) });
        feedback.error("다른 선생님이 합산 설정을 변경했습니다. 최신 순서를 확인한 뒤 다시 이동해 주세요.");
      } else feedback.error("순서 변경 실패");
    }
  }, [meta, sessionId, qc]);

  useImperativeHandle(ref, () => ({
    flushAnswerChanges: async () => { await answerEditRef.current?.flush(); },
    hasPendingAnswerChanges: () => answerEditRef.current?.hasPending() ?? false,
    flushPendingChanges: () => tableRef.current?.flushPendingChanges?.()
      ?? Promise.resolve({ savedCount: 0, projectionPendingCount: 0 }),
    getPendingSnapshot: () => tableRef.current?.getPendingSnapshot?.() ?? [],
    applyDraftPatch: (changes) => {
      const table = tableRef.current;
      if (!table) return false;
      table.applyDraftPatch(changes);
      return true;
    },
    commitActiveCell: () => tableRef.current?.commitActiveCell?.() ?? true,
    undoLastChange: () => tableRef.current?.undoLastChange?.() ?? false,
    redoLastChange: () => tableRef.current?.redoLastChange?.() ?? false,
    hasUncommittedActiveCell: () => tableRef.current?.hasUncommittedActiveCell?.() ?? false,
  }), []);

  const attendanceMap = useMemo(() => {
    const list = attendanceList?.data ?? [];
    const map: Record<number, string> = {};
    for (const row of allRows) {
      if (row.attendance_status) map[row.enrollment_id] = row.attendance_status;
    }
    for (const a of list) {
      const item = a as { enrollment_id?: number; enrollment?: number; status?: string };
      const eid = item?.enrollment_id ?? item?.enrollment;
      if (eid != null && item?.status) map[Number(eid)] = String(item.status);
    }
    return map;
  }, [allRows, attendanceList]);

  useEffect(() => {
    if (!onSelectionChange || selectedEnrollmentIds.length === 0) return;
    const eligibleIds = new Set(allRows.filter((row) => row.assessment_todo_eligible !== false).map((row) => row.enrollment_id));
    const next = selectedEnrollmentIds.filter((id) => eligibleIds.has(id));
    if (next.length !== selectedEnrollmentIds.length) onSelectionChange(next, "roster");
  }, [allRows, onSelectionChange, selectedEnrollmentIds]);

  /** enrollment_id → attendance record id (for PATCH API) */
  const attendanceIdMap = useMemo(() => {
    const list = attendanceList?.data ?? [];
    const map: Record<number, number> = {};
    for (const a of list) {
      const item = a as { enrollment_id?: number; enrollment?: number; id?: number };
      const eid = item?.enrollment_id ?? item?.enrollment;
      if (eid != null && item?.id != null) map[Number(eid)] = Number(item.id);
    }
    return map;
  }, [attendanceList]);

  const handleAttendanceChange = useCallback(async (enrollmentId: number, newStatus: string) => {
    const record = attendanceList?.data.find((item) => item.id === attendanceIdMap[enrollmentId]);
    if (!record) return;
    const change = await prepareStatusChange(record, newStatus);
    if (!change) return;
    try {
      const { saveScoreAttendance } = await import("../api/saveScoreAttendance");
      await saveScoreAttendance(qc, record.id, change, sessionId, lectureId);
    } catch {
      void qc.invalidateQueries({ queryKey: scoresQueryKeys.attendance(sessionId) });
      feedback.error("출결 변경에 실패했습니다. 현재 상태를 확인한 뒤 다시 시도해 주세요.");
    }
  }, [attendanceIdMap, attendanceList, prepareStatusChange, qc, sessionId, lectureId]);

  const rows = useMemo(() => {
    const searchedRows = allRows.filter((row) => (
      matchesSessionScoreStudentSearch(row.student_name ?? "", search)
    ));
    if (summaryColumnMode !== "exam_wrong") return searchedRows;
    return searchedRows.filter((row) => matchesSessionRowExamReviewFilter(row, examReviewFilter));
  }, [allRows, examReviewFilter, search, summaryColumnMode]);

  // 드로어에 항상 최신 rows 데이터를 전달 (쿼리 갱신 시 자동 반영)
  const drawerRow = useMemo(
    () => (drawerEnrollmentId != null ? allRows.find((r) => r.enrollment_id === drawerEnrollmentId) ?? null : null),
    [allRows, drawerEnrollmentId],
  );

  const [selectedEnrollmentId, setSelectedEnrollmentId] = useState<number | null>(null);
  const [selectedColIndex, setSelectedColIndex] = useState<number>(0); // editable columns index
  const [focusRequest, setFocusRequest] = useState<{ cell: ScoreActiveCell; sessionId: number; schedule?: string } | null>(null);
  const prevEditModeRef = useRef(false);

  const examCols = meta?.exams ?? EMPTY_EXAM_COLS;
  const homeworkCols = meta?.homeworks ?? EMPTY_HOMEWORK_COLS;
  const editableCols = useMemo((): ScoreCellRef[] => {
    const list: ScoreCellRef[] = [];
    if (isEditMode) {
      examCols.forEach((e) => {
        if (examEditTotal) list.push({ type: "exam", examId: e.exam_id, sub: "total" });
        if (examEditObjective) list.push({ type: "exam", examId: e.exam_id, sub: "objective" });
        if (examEditSubjective) list.push({ type: "exam", examId: e.exam_id, sub: "subjective" });
      });
      if (homeworkEdit) homeworkCols.forEach((h) => list.push({ type: "homework", homeworkId: h.homework_id }));
    }
    return list;
  }, [examCols, homeworkCols, isEditMode, examEditTotal, examEditObjective, examEditSubjective, homeworkEdit]);

  const rowIndex = useMemo(() => {
    if (selectedEnrollmentId == null) return 0;
    const i = rows.findIndex((r) => r.enrollment_id === selectedEnrollmentId);
    return i >= 0 ? i : 0;
  }, [rows, selectedEnrollmentId]);

  const clampCol = useCallback((i: number) => {
    if (editableCols.length <= 0) return 0;
    return Math.max(0, Math.min(i, editableCols.length - 1));
  }, [editableCols.length]);

  const ensureSelection = useCallback((from: Element | null = document.activeElement) => {
    if (!rows.length || editableCols.length === 0) return { r: 0, c: 0, ok: false as const };
    // Keyboard focus can enter a cell before the table has selected it.
    // Resolve movement from that cell without publishing an edit lease on focus.
    const key = from?.closest<HTMLTableCellElement>("td[data-score-cell]")?.dataset.scoreCell;
    if (key) {
      const enrollmentId = Number(key.split(":")[1]);
      const r = rows.findIndex((row) => row.enrollment_id === enrollmentId);
      const c = editableCols.findIndex((col) => activeScoreCellKey({ ...col, enrollmentId }) === key);
      if (r >= 0 && c >= 0) return { r, c, ok: true as const };
    }
    const r = Math.max(0, Math.min(rowIndex, rows.length - 1));
    const c = clampCol(selectedColIndex);
    return { r, c, ok: true as const };
  }, [rows, editableCols, rowIndex, clampCol, selectedColIndex]);

  const focusAt = useCallback((r: number, c: number): boolean => {
    if (r < 0 || r >= rows.length || c < 0 || c >= editableCols.length) return false;
    const row = rows[r];
    const col = editableCols[c];
    if (!row || !col) return false;
    // DOM에 실제 입력기가 없는 미배정·잠금 셀은 선택하지 않는다.
    const focused = tableRef.current?.imperativeFocusCell({
      enrollmentId: row.enrollment_id,
      ...col,
    } as Parameters<ScoresTableHandle["imperativeFocusCell"]>[0]) ?? false;
    if (!focused) return false;
    setSelectedEnrollmentId(row.enrollment_id);
    setSelectedColIndex(c);
    return true;
  }, [rows, editableCols]);

  useLayoutEffect(() => {
    if (!focusRequest) return;
    if (!isEditMode || focusRequest.sessionId !== sessionId || focusRequest.schedule !== schedule) {
      setFocusRequest(null);
      return;
    }
    const { cell } = focusRequest;
    const claimedRow = rows.findIndex((row) => row.enrollment_id === cell.enrollmentId);
    const claimedColumn = editableCols.findIndex((column) => {
      if (cell.type === "homework") return column.type === "homework" && column.homeworkId === cell.homeworkId;
      return column.type === "exam" && column.examId === cell.examId && column.sub === cell.sub
        && (column.sub !== "item" || column.questionId === cell.questionId);
    });
    // A successful lease transfer can resolve before React replaces the old
    // collaborator with an input. Retry when the editor list commits again.
    if (claimedRow < 0 || claimedColumn < 0 || focusAt(claimedRow, claimedColumn)) setFocusRequest(null);
  }, [activeEditors, editableCols, focusAt, focusRequest, isEditMode, rows, schedule, sessionId]);

  const focusLinear = useCallback((r: number, c: number, direction: 1 | -1) => {
    const columnCount = editableCols.length;
    if (columnCount === 0) return false;
    const total = rows.length * columnCount;
    let index = (r * columnCount) + c + direction;
    while (index >= 0 && index < total) {
      const nextRow = Math.floor(index / columnCount);
      const nextCol = index % columnCount;
      if (focusAt(nextRow, nextCol)) return true;
      index += direction;
    }
    return false;
  }, [editableCols.length, rows.length, focusAt]);

  const focusVertical = useCallback((r: number, c: number, direction: 1 | -1) => {
    let nextRow = r + direction;
    while (nextRow >= 0 && nextRow < rows.length) {
      if (focusAt(nextRow, c)) return true;
      nextRow += direction;
    }
    return false;
  }, [rows.length, focusAt]);

  const focusFirstAvailable = useCallback(() => {
    // A blank sheet can finish acquiring its edit lease after the teacher
    // has already started typing in a dialog above the table.
    if (document.activeElement?.closest('[role="dialog"], [role="alertdialog"], dialog[open]')) return false;
    const columnCount = editableCols.length;
    for (let r = 0; r < rows.length; r += 1) {
      for (let c = 0; c < columnCount; c += 1) {
        if (focusAt(r, c)) return true;
      }
    }
    return false;
  }, [editableCols.length, rows.length, focusAt]);

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!isEditMode) return;
    const cur = ensureSelection();
    if (!cur.ok) return;

    const key = e.key;
    const isTab = key === "Tab";

    if (key === "Enter") {
      if (e.target !== e.currentTarget) return;
      e.preventDefault();
      onRequestMoveWithinRow(e.shiftKey, e.currentTarget);
      return;
    }
    if (key === "ArrowDown") {
      e.preventDefault();
      focusVertical(cur.r, cur.c, 1);
      return;
    }
    if (key === "ArrowUp") {
      e.preventDefault();
      focusVertical(cur.r, cur.c, -1);
      return;
    }
    if (key === "ArrowRight" || (isTab && !e.shiftKey)) {
      e.preventDefault();
      focusLinear(cur.r, cur.c, 1);
      return;
    }
    if (key === "ArrowLeft" || (isTab && e.shiftKey)) {
      e.preventDefault();
      focusLinear(cur.r, cur.c, -1);
      return;
    }
  };

  const onRequestMoveNext = useCallback(() => {
    const cur = ensureSelection();
    if (!cur.ok) return false;
    const moved = focusLinear(cur.r, cur.c, 1);
    if (!moved) tableRef.current?.commitActiveCell();
    return moved;
  }, [ensureSelection, focusLinear]);

  const onRequestMovePrev = useCallback(() => {
    const cur = ensureSelection();
    if (!cur.ok) return false;
    const moved = focusLinear(cur.r, cur.c, -1);
    if (!moved) tableRef.current?.commitActiveCell();
    return moved;
  }, [ensureSelection, focusLinear]);

  const onRequestMoveWithinRow = useCallback((backward: boolean, from: HTMLElement) => {
    const cur = ensureSelection(from);
    if (!cur.ok) return;
    const direction = backward ? -1 : 1;
    for (let c = cur.c + direction; c >= 0 && c < editableCols.length; c += direction) {
      if (focusAt(cur.r, c)) return;
    }
    // Commit at the row boundary and leave keyboard navigation on this student.
    if (tableRef.current?.commitActiveCell()) focusAt(cur.r, cur.c);
  }, [editableCols.length, ensureSelection, focusAt]);

  const onRequestMoveDown = useCallback(() => {
    const cur = ensureSelection();
    if (!cur.ok) return;
    // 마지막 입력 가능 행도 이동 성공 시와 같이 현재 셀을 확정한다.
    if (!focusVertical(cur.r, cur.c, 1)) tableRef.current?.commitActiveCell();
  }, [ensureSelection, focusVertical]);

  const onRequestMoveUp = useCallback(() => {
    const cur = ensureSelection();
    if (!cur.ok) return;
    if (!focusVertical(cur.r, cur.c, -1)) tableRef.current?.commitActiveCell();
  }, [ensureSelection, focusVertical]);

  useEffect(() => {
    if (!isEditMode) {
      prevEditModeRef.current = false;
      setSelectedEnrollmentId(null);
      return;
    }
    // 편집 모드 진입 시에만 첫 점수 셀 자동 포커스
    const justEntered = !prevEditModeRef.current;
    prevEditModeRef.current = true;
    if (justEntered && rows.length > 0 && editableCols.length > 0) {
      const timer = setTimeout(() => {
        focusFirstAvailable();
      }, 0);
      return () => clearTimeout(timer);
    }
  }, [isEditMode, rows, editableCols.length, focusFirstAvailable]);

  useEffect(() => {
    if (!rows.length) {
      setSelectedEnrollmentId(null);
      return;
    }

    if (!isEditMode) return;

    // Initial selection belongs to focusFirstAvailable: the first row may be
    // held by another document, including this tab's pre-reload document.
    if (selectedEnrollmentId == null) return;
    const exists = rows.some((r) => r.enrollment_id === selectedEnrollmentId);
    if (!exists) {
      setSelectedEnrollmentId(null);
      focusFirstAvailable();
    }
    // colIndex clamp
    setSelectedColIndex((prev) => clampCol(prev));
  }, [rows, selectedEnrollmentId, isEditMode, clampCol, focusFirstAvailable]);

  /** Stable object — prevents ScoresTable from seeing a new prop reference every render */
  const selectedCell = useMemo(() => {
    if (selectedEnrollmentId == null) return null;
    const col = editableCols[clampCol(selectedColIndex)];
    return col ? ({ enrollmentId: selectedEnrollmentId, ...col } as FocusScoreCell) : null;
  }, [selectedEnrollmentId, selectedColIndex, editableCols, clampCol]);

  useEffect(() => {
    if (!isEditMode || !selectedCell) {
      onActiveCellChange?.(null);
      return;
    }
    onActiveCellChange?.(selectedCell);
  }, [isEditMode, onActiveCellChange, selectedCell]);

  const [checkingProgress, setCheckingProgress] = useState(false);
  const { pendingCount, attentionCount } = useMemo(() => ({
    pendingCount: rows.filter(row => row.homework_progress_refresh === "pending").length,
    attentionCount: rows.filter(row => row.homework_progress_refresh === "attention").length,
  }), [rows]);
  const hasProgressNotice = pendingCount + attentionCount > 0;
  // Keep the mounted editor on transient read failures. Never retain a rejected scope.
  const readStatus = getApiErrorStatus(error);
  const keepEditor = hasProgressNotice && isApiError(error) && error.code !== "ERR_CANCELED" &&
    (readStatus == null || readStatus === 408 || readStatus === 429 || readStatus >= 500);
  const checkProgress = async () => {
    setCheckingProgress(true);
    try {
      await refetch({ cancelRefetch: false });
    } finally {
      setCheckingProgress(false);
    }
  };
  const emptyState = isLoading
    ? <EmptyState scope="panel" tone="loading" title="성적 불러오는 중…" />
    : (isError && !keepEditor) || !data ? (
      <EmptyState
        scope="panel"
        tone="error"
        title="성적을 불러오지 못했습니다"
        description="네트워크 연결을 확인하고 다시 시도해 주세요."
        actions={
          <button
            type="button"
            onClick={() => void refetch()}
            className="h-8 px-3 rounded text-sm font-medium border border-[var(--color-border-divider)] bg-[var(--color-bg-surface)] text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-surface-hover)]"
          >
            다시 시도
          </button>
        }
      />
    ) : rows.length === 0 ? (
      <EmptyState
        scope="panel"
        tone="empty"
        title={search.trim() || examReviewFilter !== "all" ? "조건에 맞는 학생이 없습니다" : "아직 등록된 수강생이 없어요"}
        description={search.trim() || examReviewFilter !== "all"
          ? "이름 검색어나 테스트 오답 필터를 바꿔보세요."
          : "이 세션에 수강생을 먼저 등록해주세요. 등록 후 자동으로 성적 입력표가 만들어집니다."}
      />
    ) : null;

  return (
    <div className="flex flex-col gap-4">
      {secessionDialog}
      {totalsEditor?.sessionId === sessionId && (
        <Suspense fallback={<div role="status">합산 설정을 불러오는 중...</div>}>
          <AssessmentTotalsModal key={totalsEditor.sessionId} sessionId={totalsEditor.sessionId} meta={totalsEditor.meta}
            onClose={() => setTotalsEditor(current => current === totalsEditor ? null : current)} />
        </Suspense>
      )}
      {emptyState ?? <>
      {hasProgressNotice && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <div role="status" className="min-w-0 break-keep">
            {pendingCount > 0 && <div>점수 저장됨 · 진도 반영 중 {pendingCount}명</div>}
            {attentionCount > 0 && <div>진도 반영 확인 필요 {attentionCount}명 · 저장한 점수는 다시 입력할 필요가 없습니다.</div>}
            {isError && <div className="text-[var(--color-error)]">진도를 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.</div>}
          </div>
          <Button
            size="sm"
            className="min-h-11 sm:min-h-0"
            loading={checkingProgress}
            onMouseDown={event => event.preventDefault()}
            onClick={() => void checkProgress()}
          >
            진도 다시 조회
          </Button>
        </div>
      )}
      <div
        tabIndex={0}
        className="min-w-0 overflow-x-auto outline-none"
        onKeyDown={handleGridKeyDown}
      >
        <ScoresTable
          ref={setTableHandle}
          rows={rows}
          meta={meta}
          sessionId={sessionId}
          attendanceMap={attendanceMap}
          attendanceIdMap={attendanceIdMap}
          onAttendanceChange={handleAttendanceChange}
          isEditMode={isEditMode}
          examEditTotal={examEditTotal}
          examEditObjective={examEditObjective}
          examEditSubjective={examEditSubjective}
          homeworkEdit={homeworkEdit}
          scoreDisplayMode={scoreDisplayMode}
          scoreFormat={scoreFormat}
          viewFilter={viewFilter}
          summaryColumnMode={summaryColumnMode}
          hiddenTotalColumns={hiddenTotalColumns}
          onHideTotalColumn={onHideTotalColumn}
          selectedEnrollmentId={selectedEnrollmentId}
          selectedCell={selectedCell}
          activeEditors={activeEditors}
          onClaimOwnCell={onClaimOwnCell}
          onFocusClaimedCell={(cell) => setFocusRequest({ cell, sessionId, schedule })}
          onRequestMoveNext={onRequestMoveNext}
          onRequestMovePrev={onRequestMovePrev}
          onRequestMoveWithinRow={onRequestMoveWithinRow}
          onRequestMoveDown={onRequestMoveDown}
          onRequestMoveUp={onRequestMoveUp}
          onPendingChange={onPendingChange}
          onSelectCell={isEditMode
            ? (row, type, id, questionIdOrSub) => {
                setSelectedEnrollmentId(row.enrollment_id);
                const rIdx = rows.findIndex((r) => r.enrollment_id === row.enrollment_id);
                if (type === "exam") {
                  const sub = questionIdOrSub as "total" | "objective" | "subjective" | number | undefined;
                  const cIdx = editableCols.findIndex((c) => {
                    if (c.type !== "exam" || c.examId !== id) return false;
                    if (c.sub === "total") return sub === "total" || (sub == null && questionIdOrSub == null);
                    if (c.sub === "objective") return sub === "objective";
                    if (c.sub === "subjective") return sub === "subjective";
                    if (c.sub === "item") return typeof sub === "number" && c.questionId === sub;
                    return false;
                  });
                  const colIdx = cIdx >= 0 ? cIdx : 0;
                  setSelectedColIndex(colIdx);
                  focusAt(rIdx, colIdx);
                } else {
                  const c = editableCols.findIndex((c) => c.type === "homework" && c.homeworkId === id);
                  const colIdx = c >= 0 ? c : 0;
                  setSelectedColIndex(colIdx);
                  focusAt(rIdx, colIdx);
                }
              }
            : () => {}}
          onSelectRow={(r) => {
            if (isEditMode) setSelectedEnrollmentId(r.enrollment_id);
            setDrawerEnrollmentId((prev) =>
              prev === r.enrollment_id ? null : r.enrollment_id
            );
          }}
          selectedEnrollmentIds={selectedEnrollmentIds}
          onSelectionChange={onSelectionChange}
          onReorderColumnSwap={handleReorderSwap}
          onOpenTotals={openTotals}
          onOpenExamGrading={onOpenExamGrading}
          deleteAssessmentLocked={assessmentDeleteLocked}
        />
      </div>

      {/* 학생 상세 드로어 (편집 모드에서도 유지) */}
      {drawerRow && (
        <Suspense fallback={<div role="status">학생 성적 상세를 불러오는 중...</div>}>
          <StudentScoresDrawer
            key={drawerRow.enrollment_id}
            row={drawerRow}
            meta={meta}
            sessionId={sessionId}
            isEditMode={isEditMode}
            hasUnsavedChanges={hasUnsavedChanges}
            hasPendingScoreChanges={hasPendingScoreChanges}
            homeworkEdit={homeworkEdit}
            onSaveDrawerHomeworkScore={onSaveDrawerHomeworkScore}
            onClose={() => {
              void (answerEditRef.current?.flush() ?? Promise.resolve()).then(() => {
                setDrawerEnrollmentId(null);
                setAnswerDetail(null);
              }).catch(() => feedback.error("답안을 저장하지 못했습니다. 답안 창에서 다시 저장해 주세요."));
            }}
            onOpenAnswerDetail={(examId, enrollmentId, examTitle) => {
              setAnswerDetail({ examId, enrollmentId, examTitle });
            }}
          />
        </Suspense>
      )}

      {/* 답안 상세 드로어 (StudentScoresDrawer 에서 "답안 상세 보기" 클릭) */}
      {answerDetail && (
        <StudentResultDrawer
          examId={answerDetail.examId}
          enrollmentId={answerDetail.enrollmentId}
          studentName={drawerRow?.student_name ?? ""}
          examTitle={answerDetail.examTitle}
          scoreSessionId={sessionId}
          readOnly={!isEditMode}
          onRequestEdit={onRequestAnswerEdit}
          answerEditRef={answerEditRef}
          onClose={() => setAnswerDetail(null)}
        />
      )}

      </>}
    </div>
  );
});
