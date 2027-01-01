// PATH: src/app_teacher/domains/attendance/pages/SwipeAttendancePage.tsx
// 출석 체크 — 스와이프 UI. 우측=출석, 좌측=결석, 탭=상태 선택
import { useState, useCallback, useEffect, useRef } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { EmptyState } from "@/shared/ui/ds";
import { feedback } from "@/shared/ui/feedback";
import { useConfirm } from "@/shared/ui/confirm";
import { getApiErrorStatus } from "@/shared/api/axios";
import useAuth from "@/auth/hooks/useAuth";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { useBulkPresentUndo } from "@/shared/ui/attendance/useBulkPresentUndo";
import { EmptyActionButton } from "@teacher/shared/ui/EmptyActionButton";
import { extractApiError } from "@/shared/utils/extractApiError";
import { useTrackedTask } from "@/shared/productAnalytics";
import {
  fetchAttendanceRoster,
  updateAttendance,
  bulkSetPresent,
  bulkUndoPresent,
  type AttendanceListItem,
} from "../api";
import AttendanceCard from "../components/AttendanceCard";
import StatusBottomSheet from "../components/StatusBottomSheet";
import { teacherAttendanceQueryKeys } from "../queryKeys";
import { scoresQueryKeys } from "@/shared/api/queryKeys/scores";
import { useSecessionConfirm } from "@/shared/ui/attendance/useSecessionConfirm";
import type { SecessionScope } from "@/shared/api/contracts/attendance";
import { attendanceQueryKeys } from "@/shared/api/queryKeys/attendance";
import styles from "./SwipeAttendancePage.module.css";
import { useSessionScheduleScope } from '@/shared/hooks/useSessionScheduleScope';
import { useSessionScheduleRoster } from '@/shared/hooks/useSessionScheduleRoster';

const EMPTY_RECORDS: AttendanceListItem[] = [];

type AttendanceSummary = {
  present: number;
  absent: number;
  unset: number;
  other: number;
};

export default function SwipeAttendancePage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const sid = Number(sessionId);
  const schedule = useSessionScheduleScope();
  const [params, setParams] = useSearchParams();
  const enrollment = params.get("enrollment") ?? undefined;
  const scopeRoster = useSessionScheduleRoster(sid, schedule);
  const validSession = Number.isSafeInteger(sid) && sid > 0;
  const runTrackedTask = useTrackedTask();
  const { prepareStatusChange, secessionDialog } = useSecessionConfirm();
  const confirm = useConfirm();
  const { user } = useAuth();
  const tenantCode = getTenantCodeForApiRequest();
  const [batch, setBatch] = useBulkPresentUndo(tenantCode, user?.id, sid, schedule);
  const scope = useRef(0);
  useEffect(() => {
    const revision = scope.current;
    setSheetRecord(null);
    setUndoItem(null);
    return () => { scope.current = revision + 1; };
  }, [tenantCode, user?.id, sid, schedule, enrollment]);

  const rosterKey = teacherAttendanceQueryKeys.completeAttendanceScope(sid, schedule);
  const { data: result, isLoading, isFetching, isError, error, refetch } = useQuery({
    queryKey: enrollment === undefined ? rosterKey : [...rosterKey, enrollment],
    queryFn: () => fetchAttendanceRoster(sid, schedule, enrollment),
    enabled: validSession,
  });

  const records = result ?? EMPTY_RECORDS;
  const rosterReady = validSession && result !== undefined && !isError && (schedule === undefined || (scopeRoster.isSuccess && !scopeRoster.isError));

  const [sheetRecord, setSheetRecord] = useState<AttendanceListItem | null>(null);
  const [undoItem, setUndoItem] = useState<{
    id: number;
    prev: string;
    failed?: boolean;
  } | null>(null);

  const updateMut = useMutation({
    mutationFn: ({ id, ...payload }: {
      id: number;
      status: string;
      confirm_secession?: boolean;
      secession_scope?: SecessionScope;
      restore_scope?: SecessionScope;
    }) => runTrackedTask(
      "attendance.update",
      () => updateAttendance(id, payload),
    ),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: teacherAttendanceQueryKeys.all }),
        qc.invalidateQueries({ queryKey: teacherAttendanceQueryKeys.allSessionAttendance }),
        qc.invalidateQueries({ queryKey: teacherAttendanceQueryKeys.matrices }),
        qc.invalidateQueries({ queryKey: teacherAttendanceQueryKeys.sessionEnrollments }),
        qc.invalidateQueries({ queryKey: teacherAttendanceQueryKeys.enrolledIds }),
        qc.invalidateQueries({ queryKey: attendanceQueryKeys.lectureEnrollmentsRoot }),
        qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScoresRoot }),
      ]);
    },
    onError: (e, variables) => {
      if (variables.restore_scope) void refetch();
      feedback.error(extractApiError(e, "상태 변경 실패"));
    },
  });

  const refreshAttendance = (session: number) => Promise.all([
    qc.invalidateQueries({ queryKey: teacherAttendanceQueryKeys.attendance(session) }),
    qc.invalidateQueries({ queryKey: teacherAttendanceQueryKeys.sessionAttendance(session) }),
    qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScores(session) }),
    qc.invalidateQueries({ queryKey: teacherAttendanceQueryKeys.matrices }),
  ]);
  const bulkMut = useMutation({
    mutationFn: async ({ token, session, selectedDay }: {
      token?: string; scopeId: number; session: number; selectedDay?: string; saveReceipt: typeof setBatch;
    }) =>
      token ? bulkUndoPresent(token) : runTrackedTask("attendance.bulk-present", () => bulkSetPresent(session, selectedDay)),
    onSuccess: async (data, request) => {
      // Keep the response with the initiating session even after navigation.
      if ("restored" in data) request.saveReceipt(null);
      else if (data.updated) request.saveReceipt(data.undo_token ? {
        token: data.undo_token, updated: data.updated,
        expiresAt: Date.now() + (data.undo_expires_in ?? 600) * 1000,
      } : null);
      if (scope.current === request.scopeId) {
        setUndoItem(null);
        if ("restored" in data) {
          feedback.success(`${data.restored}명의 이전 출결을 복구했습니다.`);
        } else if (data.updated) {
          feedback.success(`${data.updated}명 출석 처리`);
        } else feedback.info("이미 전원 현장 출석입니다.");
      }
      await refreshAttendance(request.session);
    },
    onError: async (e, request) => {
      const conflict = getApiErrorStatus(e) === 409;
      if (conflict && request.token) request.saveReceipt(null);
      if (scope.current === request.scopeId) {
        feedback.error(extractApiError(e, request.token ? "전체출석을 되돌리지 못했습니다. 다시 시도해 주세요." : "전체 출석 실패"));
      }
      if (conflict) await refreshAttendance(request.session);
    },
  });
  async function confirmBulk() {
    const scopeId = scope.current;
    const approved = await confirm({
      title: schedule === undefined ? "전체 현장 출석으로 바꿀까요?" : "선택한 수업일을 현장 출석으로 바꿀까요?",
      message: "기존 결석·지각 등도 현장 출석으로 바뀝니다. 퇴원·비활성 학생은 제외됩니다.",
      review: {
        items: [
          { label: "출결 범위", value: schedule === undefined ? "차시 전체" : scopeRoster.data?.label ?? "선택한 수업일" },
          { label: "현재 명단", value: `총 ${records.length}명 · 결석·이탈 ${summary.absent}명 · 미입력 ${summary.unset}명` },
        ],
        note: "변경 후 10분 이내에 대상 출결을 다시 저장하지 않았다면 이 탭에서 되돌릴 수 있습니다.",
      },
      confirmText: "전체 현장 적용",
    });
    if (approved && scope.current === scopeId) bulkMut.mutate({ scopeId, session: sid, selectedDay: schedule, saveReceipt: setBatch });
  }

  useEffect(() => {
    if (!undoItem || undoItem.failed || updateMut.isPending || bulkMut.isPending || secessionDialog) return;
    const timer = setTimeout(() => setUndoItem(null), 3000);
    return () => clearTimeout(timer);
  }, [undoItem, updateMut.isPending, bulkMut.isPending, secessionDialog]);

  const handleStatusChange = useCallback(
    async (attendanceId: number, status: string) => {
      if (!rosterReady || updateMut.isPending || bulkMut.isPending) return;
      const prev = records.find((r) => r.id === attendanceId);
      if (!prev || (prev.status === status && status !== "SECESSION")) return;
      const change = await prepareStatusChange(prev, status);
      if (!change) return;
      updateMut.mutate({ id: attendanceId, ...change }, {
        onSuccess: () => {
          if (status === "SECESSION") {
            setUndoItem(null);
            feedback.success("퇴원 처리되었습니다. 기존 성적·출결·시청 기록은 보관됩니다.");
          } else if (change.restore_scope) {
            setUndoItem(change.restore_scope === "session" ? { id: attendanceId, prev: prev.status } : null);
            feedback.success("수강을 복구하고 출결을 저장했습니다.");
          } else setUndoItem({ id: attendanceId, prev: prev.status });
        },
      });
    },
    [records, rosterReady, updateMut, bulkMut.isPending, prepareStatusChange],
  );

  const handleUndo = useCallback(async () => {
    if (undoItem && !updateMut.isPending && !bulkMut.isPending) {
      const record = records.find((row) => row.id === undoItem.id);
      if (!record) return;
      const change = await prepareStatusChange(record, undoItem.prev, { rewithdrawSession: undoItem.prev === "SECESSION" });
      if (!change) return;
      updateMut.mutate({ id: undoItem.id, ...change }, {
        onSuccess: () => setUndoItem(null),
        onError: () => setUndoItem({ ...undoItem, failed: true }),
      });
    }
  }, [undoItem, updateMut, bulkMut.isPending, prepareStatusChange, records]);

  // Summary
  const summary = records.reduce(
    (acc: AttendanceSummary, r) => {
      if (["PRESENT", "ONLINE", "LATE", "SUPPLEMENT"].includes(r.status))
        acc.present++;
      else if (["ABSENT", "RUNAWAY"].includes(r.status)) acc.absent++;
      else if (r.status === "UNSET") acc.unset++;
      else acc.other++;
      return acc;
    },
    { present: 0, absent: 0, unset: 0, other: 0 },
  );

  return (
    <div className={styles.root}>
      {/* Header */}
      <div className={styles.header}>
        <BackBtn onClick={() => navigate(-1)} />
        <h1 className={styles.title}>
          출석 체크
        </h1>
        {enrollment !== undefined ? <button type="button" className={styles.bulkButton}
          onClick={() => {
            const full = new URLSearchParams(params);
            full.delete("enrollment");
            setParams(full, { replace: true });
          }}>전체 명단 보기</button> : <button
          onClick={() => void confirmBulk()}
          disabled={!rosterReady || isFetching || !records.length || bulkMut.isPending || updateMut.isPending}
          className={styles.bulkButton}
        >
          {schedule === undefined ? '전체출석' : '수업일 전체출석'}
        </button>}
      </div>
      {schedule !== undefined && <div role={scopeRoster.isError ? 'alert' : 'status'}>
        {scopeRoster.isError ? <><p>선택한 수업일을 확인하지 못했습니다.</p><EmptyActionButton onClick={() => void scopeRoster.refetch()}>수업일 다시 불러오기</EmptyActionButton></> : scopeRoster.data ? <p>{scopeRoster.data.label}</p> : <p>수업일 확인 중…</p>}
      </div>}

      {/* Summary bar */}
      {rosterReady && <div className={styles.summaryBar}>
        <span className={styles.summaryPresent}>
          출석 {summary.present}
        </span>
        <span className={styles.summaryAbsent}>
          결석 {summary.absent}
        </span>
        {summary.unset > 0 && (
          <span className={styles.summaryOther}>
            미입력 {summary.unset}
          </span>
        )}
        {summary.other > 0 && (
          <span className={styles.summaryOther}>
            기타 {summary.other}
          </span>
        )}
        <span className={styles.summaryTotal}>
          총 {records.length}명
        </span>
      </div>}

      {/* Hint */}
      <div className={styles.hint} role="status">
        {updateMut.isPending || bulkMut.isPending
          ? "출결 저장 중…"
          : "우측 스와이프 = 현장 · 좌측 = 결석 · 탭 = 상태 선택"}
      </div>

      {batch && enrollment === undefined && <div className={styles.bulkReceipt}>
        <span role="status">{batch.updated}명 현장 출석 적용 · {new Date(batch.expiresAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}까지</span>
        <button type="button" disabled={bulkMut.isPending || updateMut.isPending}
          onClick={() => bulkMut.mutate({ token: batch.token, scopeId: scope.current, session: sid, saveReceipt: setBatch })}>
          전체출석 되돌리기
        </button>
      </div>}
      {/* Cards */}
      {isLoading || (schedule !== undefined && scopeRoster.isPending) ? (
        <EmptyState scope="panel" tone="loading" title="불러오는 중…" />
      ) : schedule !== undefined && scopeRoster.isError ? null : !validSession || isError ? (
        <EmptyState
          scope="panel"
          tone="error"
          title="출석 명단을 불러오지 못했습니다"
          description={validSession
            ? extractApiError(error, "전체 명단을 다시 불러온 뒤 출석을 입력해 주세요.")
            : "차시 정보를 확인한 뒤 다시 열어 주세요."}
          actions={
            validSession ? (
              <EmptyActionButton variant="secondary" onClick={() => void refetch()} disabled={isFetching}>
                다시 시도
              </EmptyActionButton>
            ) : (
              <EmptyActionButton variant="secondary" onClick={() => navigate(-1)}>
                차시로 돌아가기
              </EmptyActionButton>
            )
          }
        />
      ) : records.length > 0 ? (
        <div className={styles.cardList}>
          {records.map((r) => (
            <AttendanceCard
              key={r.id}
              record={r}
              onStatusChange={handleStatusChange}
              onTap={(record) => {
                if (!updateMut.isPending && !bulkMut.isPending) setSheetRecord(record);
              }}
            />
          ))}
        </div>
      ) : enrollment !== undefined ? (
        <EmptyState scope="panel" tone="empty" title="선택한 학생의 출결이 보이지 않습니다."
          description="전체 명단에서 수업일과 배정 상태를 확인해 주세요." />
      ) : (
        <EmptyState
          scope="panel"
          tone="empty"
          title="출석 데이터가 없습니다"
          description="차시에 수강생이 등록되면 출석 체크 카드가 자동으로 표시됩니다."
          actions={
            <EmptyActionButton variant="secondary" onClick={() => navigate(-1)}>
              차시로 돌아가기
            </EmptyActionButton>
          }
        />
      )}

      {/* Bottom sheet */}
      <StatusBottomSheet
        open={!!sheetRecord}
        record={sheetRecord}
        onSelect={handleStatusChange}
        onClose={() => setSheetRecord(null)}
      />
      {secessionDialog}

      {/* Undo snackbar */}
      {undoItem && (
        <div className={styles.undoSnackbar} role="status">
          <span>{undoItem.failed ? "되돌리지 못했습니다. 다시 시도해 주세요." : "상태가 변경되었습니다"}</span>
          <button
            onClick={handleUndo}
            disabled={updateMut.isPending || bulkMut.isPending}
            className={styles.undoButton}
          >
            되돌리기
          </button>
          {undoItem.failed && <button
            onClick={() => setUndoItem(null)}
            disabled={updateMut.isPending || bulkMut.isPending}
            className={styles.undoButton}
          >
            닫기
          </button>}
        </div>
      )}
    </div>
  );
}

function BackBtn({ onClick }: { onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={styles.backButton}
    >
      <svg
        width={20}
        height={20}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <polyline points="15 18 9 12 15 6" />
      </svg>
    </button>
  );
}
