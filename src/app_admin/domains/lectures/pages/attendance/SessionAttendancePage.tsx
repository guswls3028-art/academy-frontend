// PATH: src/app_admin/domains/lectures/pages/attendance/SessionAttendancePage.tsx
// Design: students 도메인과 동일 — 검색·필터·컬럼정렬·툴바(수강생 등록만)
// 학생 공통 메모와 수강등록 소유 강의 메모를 학생 행의 마지막 열에 표시
import { useState, useMemo, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router";
import { RotateCcw, ShieldCheck, X } from "lucide-react";
import { useIsMobile } from "@/shared/hooks/useIsMobile";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  fetchAttendance,
  updateAttendance,
  deleteAttendance,
  downloadAttendanceExcel,
  bulkSetPresent,
  bulkUndoPresent,
  type AttendanceListItem,
} from "@admin/domains/lectures/api/attendance";
import api, { getApiErrorStatus } from "@/shared/api/axios";
import { EmptyState, Button } from "@/shared/ui/ds";
import { DomainListToolbar, DomainTable, STUDENTS_TABLE_COL, useTableColumnPrefs, ResizableTh } from "@/shared/ui/domain";
import type { TableColumnDef } from "@/shared/ui/domain";
import StudentNameWithLectureChip from "@/shared/ui/chips/StudentNameWithLectureChip";
import StudentDetailLink from "@admin/domains/students/public/StudentDetailLink";
import { ORDERED_ATTENDANCE_STATUS, type AttendanceStatus } from "@/shared/ui/badges/attendanceStatus";
import { formatPhone } from "@/shared/utils/formatPhone";
import { feedback } from "@/shared/ui/feedback/feedback";
import { extractApiError } from "@/shared/utils/extractApiError";
import {
  getTenantUserLocalKey,
  setLocalItem,
} from "@/shared/utils/safeLocalStorage";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { useConfirm } from "@/shared/ui/confirm";
import { useSecessionConfirm } from "@/shared/ui/attendance/useSecessionConfirm";
import type { SecessionScope } from "@/shared/api/contracts/attendance";
import { useSendMessageModal } from "@admin/domains/messages/context/SendMessageModalContext";
import { fetchMessageTemplates } from "@admin/domains/messages/api/messages.api";
import { scoreMessageStudentVars, buildScoreVars, buildScoreDetail, collectHighestScores } from "@/shared/scoring/scoreReport";
import { fetchSessionScores } from "@/shared/api/contracts/sessionScores";
import { scoresQueryKeys } from "@/shared/api/queryKeys/scores";
import { sessionScheduleQueryKeys } from "@/shared/api/queryKeys/sessionSchedules";
import useAuth from "@/auth/hooks/useAuth";
import { adminLectureQueryKeys } from "../../queryKeys";
import NotificationPreviewModal from "@/shared/ui/notifications/NotificationPreviewModal";
import { arrivalOverviewQueryKey } from "@/shared/api/contracts/arrivalOverview";
import { notificationQueryKeys } from "@/shared/api/queryKeys/notifications";
import ArrivalPlanCell, { type ArrivalPlanPayload } from "./ArrivalPlanCell";
import AttendanceStatusOptions from "./AttendanceStatusOptions";
import AttendanceSortButtons from "./AttendanceSortButtons";
import AttendanceStatusFilter from "./AttendanceStatusFilter";
import { useBulkPresentUndo } from "@/shared/ui/attendance/useBulkPresentUndo";
import StudentLectureMemo from "@/shared/ui/enrollment/StudentLectureMemo";
import { DEFAULT_ATTENDANCE_SORT, getStoredAttendanceSort, type AttendanceSort, type AttendanceSortColumn } from "./attendanceSort";
import "./attendance-ui.css";
import AttendanceToolsDialog from "./AttendanceToolsDialog";
import { useSessionScheduleScope } from "@/shared/hooks/useSessionScheduleScope";

import AttendanceSessionPage from "./AttendanceSessionPage";

const PAGE_SIZE = 50;
const col = STUDENTS_TABLE_COL;
type SelectedStudent = Pick<AttendanceListItem, "student_id" | "enrollment_id">;

function selectedStudent(row: AttendanceListItem): SelectedStudent {
  return { student_id: row.student_id ?? row.enrollment?.student_id, enrollment_id: row.enrollment_id };
}

const STATUS_COLUMN = { key: "status", label: "출결 상태", defaultWidth: 316, minWidth: 312, maxWidth: 420 } satisfies TableColumnDef;
type SessionAttendancePageProps = {
  sessionId: number;
  lectureId?: number;
  sessionType?: string | null;
  sessionDate?: string | null;
  sessionSelector: ReactNode;
  onOpenEnrollModal?: () => void;
};

function toAttendanceStatus(status: string | null | undefined): AttendanceStatus {
  const value = status as AttendanceStatus;
  return ORDERED_ATTENDANCE_STATUS.includes(value) ? value : "UNSET";
}

export default function SessionAttendancePage({
  sessionId,
  lectureId,
  sessionType,
  sessionDate,
  sessionSelector,
  onOpenEnrollModal,
}: SessionAttendancePageProps) {
  const location = useLocation();
  const schedule = useSessionScheduleScope();
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const requestedView = new URLSearchParams(location.search).get("view");
  const attendanceView = requestedView === "sessions" && lectureId != null ? "sessions" : "list";
  const [toolsLocationKey, setToolsLocationKey] = useState<string | null>(null);
  const toolsOpen = requestedView === "tools" || toolsLocationKey === location.key;
  const listParams = new URLSearchParams(location.search);
  const targetParam = listParams.get("enrollment");
  const targetEnrollment = targetParam === null ? undefined : Number(targetParam);
  const enrollmentFilter = targetParam !== null && (!/^\d+$/.test(targetParam) || !Number.isSafeInteger(targetEnrollment))
    ? 0 : targetEnrollment;
  listParams.delete("view");
  const listPath = `${location.pathname}${listParams.size ? `?${listParams}` : ""}`;
  const contentRef = useRef<HTMLDivElement>(null);
  const previousView = useRef(attendanceView);
  const sessionsPath = `${listPath}${listParams.size ? "&" : "?"}view=sessions`;
  const qc = useQueryClient();
  const confirm = useConfirm();
  const { prepareStatusChange, secessionDialog } = useSecessionConfirm();
  const { user } = useAuth();
  const tenantCode = getTenantCodeForApiRequest();
  const [bulkPresentUndo, setBulkPresentUndo] = useBulkPresentUndo(tenantCode, user?.id, sessionId, schedule);
  const sortStorageKey = getTenantUserLocalKey("attendance:sort", user?.id);
  const previousSortStorageKey = user?.id ? `attendance:sort:u${user.id}` : null;
  const { openSendMessageModal } = useSendMessageModal();
  const [selection, setSelection] = useState(() => new Map<number, SelectedStudent>());
  const [preparing, setPreparing] = useState(false);
  const [resultError, setResultError] = useState("");
  const preparation = useRef<AbortController | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [bulkPresentBusy, setBulkPresentBusy] = useState(false);
  const [pendingStatusIds, setPendingStatusIds] = useState<Set<number>>(() => new Set());
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [sort, setSort] = useState<AttendanceSort>(() => (
    getStoredAttendanceSort(sortStorageKey, previousSortStorageKey)
  ));
  const [page, setPage] = useState(1);
  const [notifModal, setNotifModal] = useState<{ type: "check_in" | "absent"; open: boolean }>({ type: "check_in", open: false });

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 250);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter]);

  useLayoutEffect(() => {
    setSelection(new Map());
    setPage(1);
  }, [tenantCode, user?.id, sessionId, schedule, enrollmentFilter]);

  useLayoutEffect(() => {
    setPreparing(false);
    setResultError("");
    return () => preparation.current?.abort();
  }, [selection, toolsOpen, location.key]);

  useEffect(() => {
    setPage(1);
    setSort(getStoredAttendanceSort(sortStorageKey, previousSortStorageKey));
  }, [previousSortStorageKey, sortStorageKey]);


  const rosterKey = adminLectureQueryKeys.attendance(sessionId, page, search, statusFilter, sort, schedule);
  const { data: attendanceResult, isLoading, isError, error, isFetching, refetch } = useQuery({
    queryKey: enrollmentFilter === undefined ? rosterKey : [...rosterKey, enrollmentFilter],
    queryFn: () =>
      fetchAttendance(sessionId, {
        page,
        page_size: PAGE_SIZE,
        search: search.trim() || undefined,
        status: statusFilter || undefined,
        ordering: sort,
        schedule,
        enrollment: enrollmentFilter,
      }),
    enabled: Number.isFinite(sessionId),
  });

  useLayoutEffect(() => {
    if (attendanceView !== "list" || previousView.current !== attendanceView) {
      contentRef.current?.closest("main")?.scrollTo({ top: 0, left: 0, behavior: "instant" });
    }
    previousView.current = attendanceView;
  }, [attendanceView, isLoading]);

  const pageData = attendanceResult?.data ?? [];
  const totalCount = attendanceResult?.count ?? 0;
  const pageSize = attendanceResult?.pageSize ?? PAGE_SIZE;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  // DRF rejects a page that disappeared after a deletion or filtered status change.
  // A valid empty page with a smaller count has the same recovery path.
  const recoveryPage = page > 1 && getApiErrorStatus(error) === 404 ? 1
    : !isError && attendanceResult && page > totalPages ? totalPages : null;
  useEffect(() => {
    if (recoveryPage !== null) setPage(recoveryPage);
  }, [recoveryPage]);

  const { data: lecture } = useQuery<{ title?: string; name?: string; color?: string | null; chip_label?: string | null }>({
    queryKey: adminLectureQueryKeys.lecture(lectureId),
    queryFn: async () => (await api.get(`/lectures/lectures/${lectureId}/`)).data,
    enabled: lectureId != null && Number.isFinite(lectureId),
  });

  const updateStatus = useMutation({
    mutationKey: ["session-attendance-change", sessionId],
    mutationFn: ({ id, ...payload }: {
      id: number;
      status: string;
      confirm_secession?: boolean;
      secession_scope?: SecessionScope;
      restore_scope?: SecessionScope;
    }) =>
      updateAttendance(id, payload),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: sessionScheduleQueryKeys.session(sessionId) });
      if (Number.isFinite(lectureId)) {
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceMatrix(lectureId) });
      }
      qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScoresRoot });
      return qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceForSession(sessionId) });
    },
    onError: (error, variables) => {
      if (variables.restore_scope) {
        void qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceForSession(sessionId) });
        feedback.error(extractApiError(error, "수강 복구에 실패했습니다. 현재 상태를 확인한 뒤 다시 시도해 주세요."));
      } else feedback.error("출석 상태 변경에 실패했습니다. 다시 시도해 주세요.");
    },
  });

  async function handleStatusChange(att: AttendanceListItem, code: AttendanceStatus) {
    if (pendingStatusIds.has(att.id) || (toAttendanceStatus(att.status) === code && code !== "SECESSION")) return;
    const change = await prepareStatusChange(att, code);
    if (!change) return;

    setPendingStatusIds((current) => new Set(current).add(att.id));
    try {
      await updateStatus.mutateAsync({ id: att.id, ...change });
      if (code === "SECESSION" || change.restore_scope) {
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceMatrix(lectureId) });
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.sessionEnrollments(sessionId) });
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceEnrolledIds(sessionId) });
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.lectureEnrollments(lectureId) });
        feedback.success(change.restore_scope ? "수강을 복구하고 출결을 저장했습니다." : `${att.name ?? "학생"} 학생이 퇴원 처리되었습니다.`);
      }
    } catch {
      // useMutation onError owns the user-facing failure message.
    } finally {
      setPendingStatusIds((current) => {
        const next = new Set(current);
        next.delete(att.id);
        return next;
      });
    }
  }

  const offPageCount = selection.size - pageData.filter(row => selection.has(row.id)).length;
  const isSupplementSession = sessionType === "SUPPLEMENT";
  // SESSION_COL_WIDTH 제거 — 매트릭스 컬럼 삭제
  const attendanceColumnDefs: TableColumnDef[] = useMemo(
    () => [
      { key: "checkbox", label: "선택", defaultWidth: col.checkbox, minWidth: 28, maxWidth: 28 },
      { key: "name", label: "이름", defaultWidth: 160, minWidth: 144, maxWidth: 400 },
      STATUS_COLUMN,
      ...(isSupplementSession
        ? [{ key: "arrival_plan", label: "등원 예정", defaultWidth: 220, minWidth: 170, maxWidth: 360 }]
        : []),
      { key: "parent_phone", label: "학부모 전화번호", defaultWidth: col.parentPhone, minWidth: 90, maxWidth: 200 },
      { key: "phone", label: "학생 전화번호", defaultWidth: col.studentPhone, minWidth: 90, maxWidth: 200 },
      { key: "memo", label: "메모", defaultWidth: 320, minWidth: 220, maxWidth: 500 },
    ],
    [isSupplementSession]
  );
  const { columnWidths, setColumnWidth } = useTableColumnPrefs("session-attendance", attendanceColumnDefs);
  const fixedColsWidth = useMemo(
    () => attendanceColumnDefs.reduce((sum, c) => sum + (columnWidths[c.key] ?? c.defaultWidth), 0),
    [attendanceColumnDefs, columnWidths]
  );
  const tableWidth = fixedColsWidth;

  const chooseSessionAction = isMobile && lectureId != null ? (
    <Button type="button" intent="secondary" size="lg" onClick={() => navigate(sessionsPath)}>차시 선택</Button>
  ) : null;

  const rosterLoading = isLoading || recoveryPage !== null;
  const readErrorDescription = "저장된 출결은 유지됩니다. 같은 검색·필터·정렬로 다시 불러와 주세요.";
  if (!rosterLoading && (isError || attendanceResult == null) && attendanceView !== "sessions") return (
    <div ref={contentRef} className="flex flex-col gap-3">
      <EmptyState
        scope="panel"
        tone="error"
        showIcon={!isMobile}
        className={isMobile ? "attendance-read-error" : undefined}
        title="출결 데이터를 불러올 수 없습니다."
        description={isMobile ? undefined : readErrorDescription}
        actions={
          <div className="flex flex-wrap justify-center gap-2">
            <Button type="button" intent="secondary" onClick={() => void refetch()} disabled={isFetching}>
              {isFetching ? "다시 불러오는 중…" : "다시 시도"}
            </Button>
            {chooseSessionAction}
          </div>
        }
        extra={isMobile ? (
          <p className="text-xs leading-relaxed text-[var(--color-text-secondary)]">{readErrorDescription}</p>
        ) : undefined}
      />
    </div>
  );

  const openTools = () => setToolsLocationKey(location.key);
  const closeTools = () => {
    setToolsLocationKey(null);
    if (requestedView === "tools") navigate(listPath + location.hash, { replace: true });
  };

  const allSelected = pageData.length > 0 && pageData.every(row => selection.has(row.id));
  function toggleRows(rows: AttendanceListItem[]) {
    setSelection(current => {
      const remove = rows.every(row => current.has(row.id));
      const next = new Map(current);
      for (const row of rows) {
        if (remove) next.delete(row.id);
        else next.set(row.id, selectedStudent(row));
      }
      return next;
    });
  }

  async function saveArrivalPlan(attendanceId: number, payload: ArrivalPlanPayload) {
    try {
      await updateAttendance(attendanceId, payload);
      await Promise.all([
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceForSession(sessionId) }),
        qc.invalidateQueries({ queryKey: arrivalOverviewQueryKey }),
        qc.invalidateQueries({ queryKey: notificationQueryKeys.operationalCounts }),
      ]);
      feedback.success("등원 예정을 저장했습니다.");
    } catch (error) {
      feedback.error(extractApiError(error, "등원 예정을 저장하지 못했습니다."));
      throw error;
    }
  }

  const handleExcelDownload = () => {
    if (lectureId != null && Number.isFinite(lectureId)) {
      downloadAttendanceExcel(lectureId);
    } else {
      feedback.info("엑셀 다운로드는 강의 단위로 제공됩니다.");
    }
  };

  const handleBulkDelete = async () => {
    if (!selection.size || deleting || preparing) return;
    const ok = await confirm({
      title: "삭제 확인",
      message: `선택한 ${selection.size}명을 이 차시에서 제외하시겠습니까?${offPageCount ? `\n현재 페이지 밖에서 선택한 ${offPageCount}명도 포함됩니다.` : ""}\n출결 목록과 성적 입력 대상에서 함께 제외됩니다.`,
      danger: true,
      confirmText: "삭제",
    });
    if (!ok) return;
    const targetIds = [...selection.keys()];
    const count = targetIds.length;
    setDeleting(true);
    try {
      const results = await Promise.allSettled(
        targetIds.map((attendanceId) => deleteAttendance(attendanceId)),
      );
      const failedCount = results.filter(result => result.status === "rejected").length;
      const succeededCount = count - failedCount;
      setSelection(current => {
        const next = new Map(current);
        results.forEach((result, index) => {
          if (result.status === "fulfilled") next.delete(targetIds[index]);
        });
        return next;
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceForSession(sessionId) }),
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.sessionEnrollments(sessionId) }),
        lectureId != null && qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceMatrix(lectureId) }),
        qc.invalidateQueries({ queryKey: sessionScheduleQueryKeys.session(sessionId) }),
        qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScores(sessionId) }),
        qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceForPdf(sessionId) }),
      ]);
      if (failedCount === 0) {
        feedback.success(`${count}명이 이 차시에서 제외되었습니다.`);
      } else if (succeededCount > 0) {
        feedback.error(`${succeededCount}명은 제외했고 ${failedCount}명은 실패했습니다. 현재 목록을 다시 확인해 주세요.`);
      } else {
        feedback.error("선택한 학생을 제외하지 못했습니다. 현재 목록을 다시 확인해 주세요.");
      }
    } finally {
      setDeleting(false);
      closeTools();
    }
  };

  async function prepareResults() {
    if (preparing || deleting || !selection.size) return;
    preparation.current?.abort();
    const request = new AbortController();
    preparation.current = request;
    setResultError("");
    setPreparing(true);
    try {
      const [templates, scoresData] = await Promise.all([
        fetchMessageTemplates("grades"),
        fetchSessionScores(sessionId, schedule),
      ]);
      if (request.signal.aborted) return;
      const byStudent = new Map(scoresData.rows.map(row => [row.student_id, row]));
      const selectedRows = new Map<number, (typeof scoresData.rows)[number]>();
      for (const { student_id: id, enrollment_id } of selection.values()) {
        const row = id == null ? undefined : byStudent.get(id);
        if (!id || !row || selectedRows.has(id) || (enrollment_id != null && row.enrollment_id !== enrollment_id)) {
          setResultError("선택한 학생과 성적 명단이 일치하지 않습니다. 출결과 수강 상태를 확인한 뒤 다시 선택해 주세요.");
          return;
        }
        selectedRows.set(id, row);
      }

      const lecture = qc.getQueryData<{ title?: string; name?: string }>(adminLectureQueryKeys.lecture(lectureId));
      const session = qc.getQueryData<{ title?: string }>(adminLectureQueryKeys.sessionDetail(sessionId));
      const lectureName = scoresData.meta?.lecture_title ?? lecture?.title ?? lecture?.name ?? "";
      const sessionTitle = scoresData.meta?.session_title ?? session?.title ?? "";
      const chosenTpl = templates.find(t => t.is_user_default && !t.is_system);
      const cohortData = schedule == null ? scoresData : await fetchSessionScores(sessionId).catch(() => {
        if (!request.signal.aborted) feedback.warning("차시 전체 최고점을 불러오지 못했습니다. 다시 열어 확인해 주세요.");
        return null;
      });
      if (request.signal.aborted) return;
      const options = { lectureName, sessionTitle, highestScores: collectHighestScores(cohortData) };
      const studentIds = [...selectedRows.keys()];
      const firstRow = selectedRows.get(studentIds[0])!;
      openSendMessageModal({
        studentIds,
        sessionId,
        recipientLabel: `수업결과 발송 — ${studentIds.length}명`,
        blockCategory: "grades",
        initialBody: chosenTpl?.body ?? "",
        initialTemplateId: chosenTpl?.id ?? null,
        initialTemplateUpdatedAt: chosenTpl?.updated_at,
        alimtalkExtraVars: {
          강의명: lectureName,
          차시명: sessionTitle,
          시험성적: buildScoreDetail(firstRow, scoresData.meta),
          ...buildScoreVars(firstRow, scoresData.meta, options),
        },
        recomputePerStudentVars: currentBody => {
          const result: Record<number, Record<string, string>> = {};
          for (const [id, row] of selectedRows) {
            const scoreVars = buildScoreVars(row, scoresData.meta, options);
            result[id] = scoreMessageStudentVars(currentBody, row, scoresData.meta, scoreVars);
          }
          return result;
        },
      });
    } catch {
      if (!request.signal.aborted) setResultError("성적과 문구를 불러오지 못했습니다. 다시 시도해 주세요.");
    } finally {
      if (preparation.current === request) {
        preparation.current = null;
        if (!request.signal.aborted) setPreparing(false);
      }
    }
  }

  const selectionCount = (
    <span className="text-sm font-semibold" aria-live="polite">
      <span>{selection.size}명 선택됨</span>
      {offPageCount > 0 && <span className="ml-2 text-xs font-normal">현재 목록 밖 {offPageCount}명 포함</span>}
    </span>
  );
  const selectionBar = (
    <div className="flex flex-wrap items-center gap-2 pl-1">
      {selectionCount}
      <Button intent="secondary" size="lg" onClick={() => setSelection(new Map())} disabled={!selection.size || deleting}>
        선택 해제
      </Button>
      <Button intent="secondary" size="lg" disabled={!selection.size || deleting || preparing} onClick={prepareResults}>
        {preparing ? "성적 확인 중…" : "수업결과 발송"}
      </Button>
      <Button
        intent="danger"
        size="lg"
        disabled={!selection.size || deleting || preparing}
        onClick={handleBulkDelete}
      >
        {deleting ? "삭제 중…" : "삭제"}
      </Button>
      {resultError && <p role="alert" className="w-full text-sm text-[var(--color-danger)]">{resultError}</p>}
    </div>
  );

  const start = Math.max(1, Math.min(page - 3, totalPages - 6));
  const end = Math.min(totalPages, start + 6);
  const pageButton = (number: number) => (
    <button key={number} type="button" aria-current={number === page ? "page" : undefined}
      onClick={() => setPage(number)}>{number}</button>
  );
  const pagination = totalPages > 1 && (
    <nav className="attendance-pages" aria-label="출결 명단 페이지">
      {start > 1 && pageButton(1)}
      {start > 2 && <span>…</span>}
      {Array.from({ length: end - start + 1 }, (_, index) => pageButton(start + index))}
      {end < totalPages - 1 && <span>…</span>}
      {end < totalPages && pageButton(totalPages)}
    </nav>
  );

  const handleBulkSetPresent = async () => {
    const ok = await confirm({
      title: schedule === undefined ? "전체 현장 출석으로 바꿀까요?" : "선택한 수업일을 현장 출석으로 바꿀까요?",
      message: "미입력·결석·지각 등 현재 상태가 있는 학생을 '현장'으로 바꿉니다.\n\n• 이미 현장인 학생은 그대로 유지됩니다.\n• 퇴원·비활성 학생은 변경하지 않습니다.\n• 변경 후 10분 이내에 대상 출결을 다시 저장하지 않은 경우에만 되돌릴 수 있습니다.",
      danger: false,
      confirmText: "전체 현장 적용",
    });
    if (!ok) return;
    setBulkPresentBusy(true);
    try {
      const result = await bulkSetPresent(sessionId, schedule);
      qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceForSession(sessionId) });
      qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceMatrix(lectureId) });
      qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScoresRoot });
      if (result.updated > 0 && result.undo_token) {
        const undoRecord = {
          token: result.undo_token,
          updated: result.updated,
          expiresAt: Date.now() + (result.undo_expires_in ?? 600) * 1000,
        };
        setBulkPresentUndo(undoRecord);
      }
      feedback.success(result.updated > 0 ? `${result.updated}명을 현장 출석으로 변경했습니다.` : "이미 전원 현장 출석입니다.");
      closeTools();
    } catch (error) {
      feedback.error(extractApiError(error, "일괄 출석 변경에 실패했습니다."));
    } finally {
      setBulkPresentBusy(false);
    }
  };

  const handleBulkUndoPresent = async () => {
    if (!bulkPresentUndo) return;
    setBulkPresentBusy(true);
    try {
      const result = await bulkUndoPresent(bulkPresentUndo.token);
      qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceForSession(sessionId) });
      qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceMatrix(lectureId) });
      qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScoresRoot });
      setBulkPresentUndo(null);
      feedback.success(`${result.restored}명의 이전 출결 상태를 복구했습니다.`);
    } catch (error) {
      if (getApiErrorStatus(error) === 409) {
        void qc.invalidateQueries({ queryKey: adminLectureQueryKeys.attendanceForSession(sessionId) });
      }
      feedback.error(extractApiError(error, "되돌리기에 실패했습니다. 현재 출결 상태를 확인해 주세요."));
    } finally {
      setBulkPresentBusy(false);
    }
  };

  const primaryAction = (
    <div className="flex flex-wrap items-center gap-2">
      {chooseSessionAction}
      <Button type="button" intent="secondary" size="lg" aria-haspopup="dialog" onClick={openTools} disabled={rosterLoading}>출결 도구</Button>
      {onOpenEnrollModal && <Button type="button" intent="primary" size="lg" onClick={onOpenEnrollModal} disabled={rosterLoading}>수강생 등록</Button>}
    </div>
  );

  const selectionSummary = selection.size > 0 ? (
    <div className="flex flex-wrap items-center gap-2">
      {selectionCount}
      <Button size="sm" intent="secondary" onClick={() => setSelection(new Map())}>선택 해제</Button>
      <Button size="sm" intent="secondary" aria-haspopup="dialog" onClick={openTools}>선택한 학생 작업</Button>
    </div>
  ) : null;

  function sortIcon(key: AttendanceSortColumn) {
    const direction = sort === key ? "▲" : sort === `-${key}` ? "▼" : "⇅";
    return <span aria-hidden className="attendance-roster__sort">{direction}</span>;
  }

  const filterSlot = (
    <>
      <AttendanceSortButtons sort={sort} onChange={changeSort} />
      <AttendanceStatusFilter value={statusFilter} onChange={setStatusFilter} />
    </>
  );

  function changeSort(nextSort: AttendanceSort) {
    setPage(1);
    setSort(nextSort);
    if (sortStorageKey) setLocalItem(sortStorageKey, nextSort);
  }

  /** 정렬 토글 핸들러 */
  function toggleSort(colKey: AttendanceSortColumn) {
    const descending = `-${colKey}` as AttendanceSort;
    const nextSort: AttendanceSort = sort === colKey
      ? descending
      : sort === descending
        ? DEFAULT_ATTENDANCE_SORT
        : colKey;
    changeSort(nextSort);
  }

  const safetyRecord = bulkPresentUndo && (
        <section className="attendance-safety-record" aria-live="polite" aria-label="최근 일괄 출결 작업">
          <div className="attendance-safety-record__icon" aria-hidden>
            <ShieldCheck size={18} />
          </div>
          <div className="attendance-safety-record__copy">
            <strong>{schedule === undefined ? "전체 현장 출석 적용됨" : "선택한 수업일 현장 출석 적용됨"}</strong>
            <span>
              {bulkPresentUndo.updated}명의 기존 상태를 바꿨습니다. 현재 상태가 그대로라면 {Math.max(1, Math.ceil((bulkPresentUndo.expiresAt - Date.now()) / 60_000))}분 안에 복구할 수 있습니다.
            </span>
          </div>
          <div className="attendance-safety-record__actions">
            <Button
              type="button"
              intent="secondary"
              size="sm"
              leftIcon={<RotateCcw size={15} />}
              onClick={handleBulkUndoPresent}
              disabled={bulkPresentBusy}
            >
              {bulkPresentBusy ? "복구 중…" : "되돌리기"}
            </Button>
            <Button
              type="button"
              intent="ghost"
              size="sm"
              onClick={() => {
                setBulkPresentUndo(null);
              }}
              aria-label="최근 작업 기록 닫기"
              title="기록 닫기"
              className="attendance-safety-record__close"
            >
              <X size={16} aria-hidden />
            </Button>
          </div>
        </section>
      );

  return (
    <div ref={contentRef} className="flex flex-col gap-4 relative">
      {attendanceView === "sessions" && lectureId != null ? (
        <AttendanceSessionPage listPath={listPath} notice={safetyRecord}>{sessionSelector}</AttendanceSessionPage>
      ) : <>
      <DomainListToolbar
        totalLabel={rosterLoading ? "…" : `총 ${totalCount}명`}
        searchSlot={
          enrollmentFilter !== undefined ? (
            <Button type="button" intent="secondary" size="sm" onClick={() => {
              const params = new URLSearchParams(location.search);
              params.delete("enrollment");
              setPage(1);
              navigate({ pathname: location.pathname, search: params.toString(), hash: location.hash }, { replace: true });
            }}>전체 명단 보기</Button>
          ) : <input
            className="ds-input max-w-[280px]"
            placeholder="이름 / 전화번호 검색"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        }
        filterSlot={filterSlot}
        primaryAction={primaryAction}
        belowSlot={!rosterLoading && (selection.size > 0 || totalPages > 1) ? <>{selectionSummary}{pagination}</> : undefined}
      />
      {!rosterLoading && safetyRecord}
      <div className="overflow-x-auto w-full attendance-memo-container" aria-busy={rosterLoading}>
        {rosterLoading ? (
          <EmptyState scope="panel" tone="loading" title="불러오는 중…" />
        ) : pageData.length === 0 ? (
          <EmptyState
            scope="panel"
            tone="empty"
            title={
              enrollmentFilter !== undefined ? "선택한 학생의 출결이 보이지 않습니다." : totalCount === 0 && !search && !statusFilter
                ? "이 차시에 수강생이 없습니다."
                : "검색 결과가 없습니다."
            }
            description={
              enrollmentFilter !== undefined ? "출결 필터를 확인하거나 전체 명단을 열어 주세요." : totalCount === 0 && !search && !statusFilter
                ? "위 '수강생 등록' 버튼으로 추가해 주세요."
                : "검색어나 필터를 변경해 보세요."
            }
            actions={
              enrollmentFilter === undefined && totalCount === 0 && !search && !statusFilter && onOpenEnrollModal ? (
                <Button type="button" intent="primary" onClick={onOpenEnrollModal}>
                  수강생 등록
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="attendance-roster">
            <DomainTable
              tableClassName="ds-table--flat ds-table--attendance"
              tableStyle={{ "--attendance-table-width": tableWidth + "px", tableLayout: "fixed" }}
              dataAttributes={{ role: "table" }}
            >
              <colgroup>
                {attendanceColumnDefs.map((c) => (
                  <col key={c.key} width={c.key === "checkbox" ? col.checkbox : (columnWidths[c.key] ?? c.defaultWidth)} />
                ))}
              </colgroup>
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader" className="ds-checkbox-cell">
                    <input type="checkbox" checked={allSelected} onChange={() => toggleRows(pageData)} aria-label="현재 페이지 전체 선택" className="cursor-pointer" />
                  </th>
                  <ResizableTh columnKey="name" dataAttributes={{ role: "columnheader" }} width={columnWidths.name ?? 160} minWidth={144} maxWidth={400} onWidthChange={setColumnWidth} scope="col" onClick={() => toggleSort("name")} className="cursor-pointer select-none" aria-sort={sort === "name" ? "ascending" : sort === "-name" ? "descending" : "none"}>
                    <span className="inline-flex items-center gap-1">이름 {sortIcon("name")}</span>
                  </ResizableTh>
                  <ResizableTh columnKey="status" dataAttributes={{ role: "columnheader" }} width={columnWidths.status ?? STATUS_COLUMN.defaultWidth} minWidth={STATUS_COLUMN.minWidth} maxWidth={STATUS_COLUMN.maxWidth} onWidthChange={setColumnWidth} scope="col" className="attendance-roster__wide-header text-center">
                    <span className="inline-flex items-center gap-1" title={sort === "not_arrived" ? "미입력·결석 학생을 먼저 표시하며 출결 저장 후 순서가 갱신됩니다." : "출결을 바꿔도 학생 명단 순서는 유지됩니다."}>
                      출결 상태
                    </span>
                  </ResizableTh>
                  {isSupplementSession && (
                    <ResizableTh
                      columnKey="arrival_plan"
                      dataAttributes={{ role: "columnheader" }}
                      className="attendance-roster__wide-header"
                      width={columnWidths.arrival_plan ?? 220}
                      minWidth={170}
                      maxWidth={360}
                      onWidthChange={setColumnWidth}
                      scope="col"
                    >
                      등원 예정
                    </ResizableTh>
                  )}
                  <ResizableTh columnKey="parent_phone" dataAttributes={{ role: "columnheader" }} width={columnWidths.parent_phone ?? col.parentPhone} minWidth={90} maxWidth={200} onWidthChange={setColumnWidth} scope="col" onClick={() => toggleSort("parent_phone")} className="cursor-pointer select-none text-center" aria-sort={sort === "parent_phone" ? "ascending" : sort === "-parent_phone" ? "descending" : "none"}>
                    <span className="inline-flex items-center gap-1">학부모 {sortIcon("parent_phone")}</span>
                  </ResizableTh>
                  <ResizableTh columnKey="phone" dataAttributes={{ role: "columnheader" }} width={columnWidths.phone ?? col.studentPhone} minWidth={90} maxWidth={200} onWidthChange={setColumnWidth} scope="col" onClick={() => toggleSort("phone")} className="cursor-pointer select-none text-center" aria-sort={sort === "phone" ? "ascending" : sort === "-phone" ? "descending" : "none"}>
                    <span className="inline-flex items-center gap-1">학생 {sortIcon("phone")}</span>
                  </ResizableTh>
                  <ResizableTh columnKey="memo" dataAttributes={{ role: "columnheader" }} width={columnWidths.memo ?? 320} minWidth={220} maxWidth={500} onWidthChange={setColumnWidth} scope="col" className="attendance-roster__wide-header">
                    메모
                  </ResizableTh>
                </tr>
              </thead>
              <tbody role="rowgroup">
                {pageData.map((att) => {
                  const studentId = att.student_id ?? att.enrollment?.student_id;
                  const studentName = att.name ?? att.student_name ?? "학생";
                  const pending = pendingStatusIds.has(att.id);
                  const canOpenStudent = Number.isInteger(studentId) && Number(studentId) > 0;
                  return (
                  <tr
                    key={att.id}
                    role="row"
                    className={[
                      selection.has(att.id) ? "ds-row-selected" : "",
                      canOpenStudent ? "cursor-pointer" : "",
                    ].filter(Boolean).join(" ")}
                    onClick={() => {
                      if (!canOpenStudent) return;
                      navigate(location, {
                        state: { backgroundLocation: location, modalStudentId: studentId },
                      });
                    }}
                  >
                    <td role="cell" className="ds-checkbox-cell" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selection.has(att.id)}
                        onChange={() => toggleRows([att])}
                        onClick={(e) => e.stopPropagation()}
                        aria-label={studentName + " 선택"}
                        className="cursor-pointer"
                      />
                    </td>
                    <td role="cell" className="attendance-roster__name text-[15px] font-bold leading-6 text-[var(--color-text-primary)] truncate align-middle">
                      <StudentDetailLink studentId={studentId} studentName={studentName}>
                        <StudentNameWithLectureChip
                          name={studentName}
                          profilePhotoUrl={att.profile_photo_url ?? undefined}
                          avatarSize={24}
                          density="compact"
                          lectures={
                            att.lecture_title
                              ? [{ lectureName: att.lecture_title, color: att.lecture_color ?? undefined, chipLabel: att.lecture_chip_label ?? undefined }]
                              : lecture
                                ? [{ lectureName: lecture.title ?? "", color: lecture.color ?? undefined, chipLabel: lecture.chip_label ?? undefined }]
                                : undefined
                          }
                          chipSize={16}
                          clinicHighlight={att.name_highlight_clinic_target === true}
                        />
                      </StudentDetailLink>
                    </td>
                    <td role="cell" className="attendance-roster__full align-middle">
                      <AttendanceStatusOptions
                        studentName={studentName}
                        value={toAttendanceStatus(att.status)}
                        pending={pending}
                        onChange={(code) => void handleStatusChange(att, code)}
                      />
                    </td>
                    {isSupplementSession && (
                      <td
                        role="cell"
                        className="attendance-roster__full align-middle"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <ArrivalPlanCell
                          studentName={att.name ?? "학생"}
                          plannedDate={att.planned_arrival_date}
                          plannedTime={att.planned_arrival_time}
                          memo={att.memo}
                          defaultDate={sessionDate}
                          onSave={(payload) => saveArrivalPlan(att.id, payload)}
                        />
                      </td>
                    )}
                    <td role="cell" className="attendance-roster__parent text-[13px] leading-6 text-[var(--color-text-secondary)] truncate align-middle text-center">
                      <span className="attendance-roster__phone-label">학부모 </span>
                      {formatPhone(att.parent_phone)}
                    </td>
                    <td role="cell" className="text-[13px] leading-6 text-[var(--color-text-secondary)] truncate align-middle text-center">
                      <span className="attendance-roster__phone-label">학생 </span>
                      {formatPhone(att.phone ?? att.student_phone)}
                    </td>
                    <td role="cell" className="attendance-roster__full align-middle" onClick={(event) => event.stopPropagation()}>
                      <div className="attendance-roster__memo-name truncate px-2 pt-1 text-[12px] font-semibold text-[var(--color-text-secondary)]" title={studentName}>
                        {studentName}
                      </div>
                      {att.enrollment_id != null ? (
                        <StudentLectureMemo compact enrollmentId={att.enrollment_id}
                          studentName={studentName}
                          lectureTitle={att.lecture_title} lectureMemo={att.lecture_memo}
                          studentMemo={att.student_memo} />
                      ) : "—"}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </DomainTable>
          </div>
        )}
      </div>

      </>}
      {attendanceView === "list" && !rosterLoading && (
        <AttendanceToolsDialog
          open={toolsOpen}
          onClose={closeTools}
          lectureId={lectureId}
          selectedCount={selection.size}
          scheduleScoped={schedule !== undefined}
          singleStudent={enrollmentFilter !== undefined}
          selectionActions={selectionBar}
          bulkPresentBusy={bulkPresentBusy}
          deleting={deleting}
          onNotify={type => setNotifModal({ type, open: true })}
          onMarkAllPresent={() => void handleBulkSetPresent()}
          onDownload={handleExcelDownload}
        />
      )}
      {/* 수동 알림 발송 모달 */}
      {secessionDialog}
      <NotificationPreviewModal
        open={notifModal.open}
        onClose={() => setNotifModal((s) => ({ ...s, open: false }))}
        mode="attendance"
        sessionId={sessionId}
        notificationType={notifModal.type}
        sendTo="parent"
      />
    </div>
  );
}
