import { useEffect, useRef, useState, type ReactNode } from "react";
import { useIsMutating, useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router";
import useAuth from "@/auth/hooks/useAuth";
import { readActiveAuthGenerationSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { AdminModal, ModalBody, ModalHeader } from "@/shared/ui/modal";
import { Button } from "@/shared/ui/ds";
import { scoresQueryKeys } from "@/shared/api/queryKeys/scores";
import { ATTENDANCE_META, type AttendanceStatus } from "@/shared/ui/badges/attendanceStatus";
import AttendanceStatusOptions from "@admin/domains/lectures/public/AttendanceStatusOptions";
import { adminSessionQueryKeys } from "../queryKeys";
import {
  fetchSessionWork, isReviewReason, isWorkScopeCurrent, matchingWork, saveUnsetMark, workPath,
  type SessionWorkGrade, type SessionWorkMark, type WorkScope,
} from "../api/sessionWork";
import styles from "./SessionWork.module.css";

type Props = {
  sessionId: number; lectureId: number; schedule: string | null;
  editing: boolean; blocked: boolean; children: ReactNode;
};
type Group = "attendance" | "grading" | "review" | "all";
const labels = { attendance: "출결 미입력", grading: "채점 대기", review: "OMR 확인", all: "차시 업무" };
const reasons = {
  subjective_pending: "서술형 채점", objective_pending: "OMR 매칭 대기",
  manual_review_required: "답안 검토", unknown: "상태 확인 필요",
};

// No student, grade or account data is sent between tabs. Two visible windows
// may not fire a visibility event when the second one finishes its task.
function workChannel(sessionId: number) {
  try {
    return new BroadcastChannel(`session-work:${sessionId}`);
  } catch {
    return null;
  }
}

export default function SessionWork({ sessionId, lectureId, schedule, blocked, editing, children }: Props) {
  const { user, authUnavailable } = useAuth();
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const target = params.has("workMark") || params.has("workEnrollment") || params.has("workExam");
  const generation = readActiveAuthGenerationSafely();
  const tenant = getTenantCodeForApiRequest();
  const scope = !blocked && !authUnavailable && generation && tenant && user?.tenantRole
    && ["owner", "admin", "teacher", "staff"].includes(user.tenantRole) && params.getAll("schedule").length <= 1
    ? { sessionId, lectureId, schedule, tenant, generation, userId: user.id, role: user.tenantRole } : null;
  if (target) {
    if (!scope) return <p role="status">로그인과 수업일을 확인 중입니다. 범위가 다르면 원래 목록에서 다시 열어 주세요.</p>;
    return (
      <WorkDestination key={JSON.stringify([pathname, search])} scope={scope} pathname={pathname} search={search}>
        {children}
      </WorkDestination>
    );
  }
  return (
    <>
      {scope && <WorkList key={JSON.stringify(scope)} scope={scope} editing={editing} />}
      {children}
    </>
  );
}

function useRoster(scope: WorkScope, enabled = true) {
  return useQuery({
    queryKey: adminSessionQueryKeys.workRoster(scope),
    queryFn: ({ signal }) => fetchSessionWork(scope, signal),
    enabled, retry: false, gcTime: 0, refetchOnMount: "always", refetchOnWindowFocus: true,
  });
}

function WorkDestination({ scope, pathname, search, children }: {
  scope: WorkScope; pathname: string; search: string; children: ReactNode;
}) {
  // Check the exact staff roster before mounting the editable screen. Keep it
  // mounted when its own successful save removes this task from the list.
  const [verified, setVerified] = useState<SessionWorkMark | SessionWorkGrade>();
  const [actor] = useState(() => JSON.stringify(scope));
  const changed = actor !== JSON.stringify(scope);
  const query = useRoster(scope, !verified && !changed);
  useEffect(() => {
    if (!verified || changed) return;
    const channel = workChannel(scope.sessionId);
    const refresh = () => channel?.postMessage("refresh");
    window.addEventListener("pagehide", refresh);
    return () => {
      window.removeEventListener("pagehide", refresh);
      channel?.close();
    };
  }, [changed, scope.sessionId, verified]);
  useEffect(() => {
    if (!verified && query.isSuccess && query.isFetchedAfterMount && !query.isFetching) {
      setVerified(matchingWork(query.data, pathname, new URLSearchParams(search)));
    }
  }, [pathname, query.data, query.isFetchedAfterMount, query.isFetching, query.isSuccess, search, verified]);
  if (changed) return <p role="alert">계정이나 수업일이 바뀌었습니다. 원래 목록에서 다시 열어 주세요.</p>;
  if (verified) {
    return <>
      <p className={styles.note}>저장한 뒤 이 탭을 닫으면 원래 차시의 업무 목록으로 돌아갑니다.</p>
      {"attendance_id" in verified ? (
        <WorkMark scope={scope} row={verified} onCheck={() => { setVerified(undefined); void query.refetch(); }} />
      ) : children}
    </>;
  }
  if (query.isPending || query.isFetching) return <p role="status">현재 처리할 수 있는지 확인 중…</p>;
  return (
    <div className={styles.strip} role="alert">
      {query.isError ? "업무 명단을 확인할 수 없습니다." : "이미 처리했거나 대상이 변경되었습니다. 원래 목록을 확인해 주세요."}
      <Button size="sm" onClick={() => void query.refetch()}>업무 다시 확인</Button>
    </div>
  );
}

function WorkMark({ scope, row, onCheck }: { scope: WorkScope; row: SessionWorkMark; onCheck: () => void }) {
  const qc = useQueryClient();
  const [saved, setSaved] = useState<AttendanceStatus>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = useRef(false);
  async function save(status: AttendanceStatus) {
    if (busy.current || saved || failed) return;
    busy.current = true;
    setPending(true);
    try {
      await saveUnsetMark(scope, row, status);
      setSaved(status);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
      if (isWorkScopeCurrent(scope)) void qc.invalidateQueries({ queryKey: scoresQueryKeys.attendance(scope.sessionId) });
    }
  }
  return (
    <section className={styles.mark} aria-label="개별 출결 입력">
      <h2>{row.student_name} · 출결</h2>
      {saved ? <p role="status">{ATTENDANCE_META[saved].label} 출결을 저장했습니다.</p>
        : failed ? <div role="alert">
          저장 결과를 확인할 수 없거나 이미 처리된 출결입니다. 명단을 다시 확인해 주세요.{" "}
          <Button size="sm" onClick={onCheck}>미입력 여부 다시 확인</Button>
        </div>
        : <AttendanceStatusOptions initialMark value="UNSET" studentName={row.student_name} pending={pending} onChange={save} />}
    </section>
  );
}

function WorkList({ scope, editing }: { scope: WorkScope; editing: boolean }) {
  const [group, setGroup] = useState<Group | null>(null);
  const [sessionChanged, setSessionChanged] = useState(false);
  const opened = useRef(false);
  const qc = useQueryClient();
  const query = useRoster(scope);
  const saving = useIsMutating({ mutationKey: ["session-attendance-change", scope.sessionId] });
  const { refetch } = query;

  useEffect(() => {
    const channel = workChannel(scope.sessionId);
    const returning = () => {
      if (document.hidden || !opened.current) return;
      opened.current = false;
      if (!isWorkScopeCurrent(scope)) { setSessionChanged(true); return; }
      void refetch({ cancelRefetch: false });
      if (editing) return;
      void qc.invalidateQueries({ queryKey: scoresQueryKeys.attendance(scope.sessionId) });
      void qc.invalidateQueries({ queryKey: scoresQueryKeys.sessionScores(scope.sessionId) });
    };
    if (channel) channel.onmessage = returning;
    window.addEventListener("focus", returning);
    document.addEventListener("visibilitychange", returning);
    return () => {
      channel?.close();
      window.removeEventListener("focus", returning);
      document.removeEventListener("visibilitychange", returning);
    };
  }, [editing, qc, refetch, scope]);

  useEffect(() => qc.getQueryCache().subscribe(event => {
    if (event.type !== "updated" || event.action.type !== "invalidate") return;
    const [root, id] = event.query.queryKey;
    if ((root === "attendance" || root === "session-scores") && id === scope.sessionId && !document.hidden) {
      void refetch({ cancelRefetch: false });
    }
  }), [qc, refetch, scope.sessionId]);

  const roster = query.isError || sessionChanged ? undefined : query.data;
  const attendance = roster?.unset ?? [];
  const grading = roster?.grading.filter(row => row.reason === "subjective_pending") ?? [];
  const review = roster?.grading.filter(row => isReviewReason(row.reason)) ?? [];
  const unknown = (roster?.grading.length ?? 0) - grading.length - review.length;
  const primary = attendance.length ? "attendance" : grading.length ? "grading" : review.length ? "review" : "attendance";
  const status = sessionChanged ? <span role="alert">로그인이 변경되었습니다. 차시를 다시 열어 주세요.</span>
    : query.isError ? <>
      <span role="status">차시 업무를 확인할 수 없습니다.</span>
      <Button size="sm" loading={query.isFetching} onClick={() => void refetch()}>업무 다시 조회</Button>
    </> : <span role="status">차시 업무 확인 중…</span>;

  function open(next: Group) {
    setGroup(next);
    void refetch({ cancelRefetch: false });
  }
  function section(kind: Exclude<Group, "all">, items: Array<SessionWorkGrade | SessionWorkMark>) {
    if (group !== kind && group !== "all") return null;
    return (
      <section className={styles.section} aria-label={labels[kind]}>
        {group === "all" && <h3>{labels[kind]}</h3>}
        {!items.length ? <p>{labels[kind]} 항목이 없습니다.</p> : (
          <ul>
            {items.map(row => {
              const grade = "exam_id" in row;
              const href = workPath(scope, row);
              const content = <>
                <strong>{row.student_name}</strong>
                {grade && <span>{row.exam_title} · {reasons[row.reason]}</span>}
                {!editing && !saving && <span>{grade ? kind === "grading" ? "채점표" : "OMR 검토" : "출결표"} 열기 ↗</span>}
              </>;
              return (
                <li key={href}>
                  {editing || saving ? <div>{content}</div> : (
                    <a href={href} target="_blank" rel="noopener noreferrer" onClick={event => {
                      if (!isWorkScopeCurrent(scope)) { event.preventDefault(); setSessionChanged(true); return; }
                      opened.current = true;
                    }}>{content}</a>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    );
  }
  return <>
    <section className={styles.strip} aria-label="차시 업무">
      {!roster ? status : <>
        {(["attendance", "grading", "review"] as const).map(kind => (
          <button key={kind} type="button" data-primary={kind === primary} onClick={() => open(kind)}>
            {labels[kind]} <strong>{kind === "attendance" ? `${attendance.length}명` : `${kind === "grading" ? grading.length : review.length}건`}</strong>
          </button>
        ))}
        <button type="button" className={styles.all} onClick={() => open("all")}
          aria-label={unknown > 0 ? "상태 확인 필요 · 차시 업무 전체 보기" : "차시 업무 전체 보기"}>
          {unknown > 0 ? "상태 확인 필요 · " : ""}전체 보기
        </button>
      </>}
    </section>
    {group && (
      <AdminModal open onClose={() => setGroup(null)} noMinimize trapFocus size="md">
        <ModalHeader title={labels[group]} description="선택한 수업일 범위 · 학생별 작업은 새 탭에서 열립니다." noIcon />
        <ModalBody>
          {!roster || query.isFetching ? status : <>
            {(editing || !!saving) && <p role="status">이 탭의 출결 저장이나 점수 편집·복구를 마친 뒤 학생을 선택해 주세요.</p>}
            {section("attendance", attendance)}
            {section("grading", grading)}
            {section("review", review)}
            {unknown > 0 && <p role="status">채점 상태를 확인할 수 없는 시험 기록이 {unknown}건 있습니다.</p>}
            <Button size="sm" onClick={() => void refetch()}>명단 새로고침</Button>
          </>}
        </ModalBody>
      </AdminModal>
    )}
  </>;
}
