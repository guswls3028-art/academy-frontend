import { useCallback, useEffect, useMemo, useState } from "react";
import { isAxiosError } from "axios";
import { Link, type To, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import { useProgram } from "@/shared/program";
import useAuth from "@/auth/hooks/useAuth";
import { reportApi, useWeeklyGuideEnabled } from "./api";
import { useRouteLeaveGuard } from "@/shared/hooks/useRouteLeaveGuard";
import GuideMedia from "@/shared/ui/guide/GuideMedia";
import tutorial from "./tutorial.json";
import ReportEditor from "./ReportEditor";
import AttendanceGuide from "./AttendanceGuide";
import GrantSettings from "./GrantSettings";
import { weeklyGuideQueryKeys } from "./queryKeys";
import styles from "./WeeklyGuide.module.css";

const approveLeave = () => window.confirm("저장하지 않은 입력 또는 확인 중인 발송이 있습니다. 이 화면에서 나갈까요?");

export default function WeeklyClassGuidePage() {
  const { sessionId } = useParams();
  const [params] = useSearchParams();
  const { program } = useProgram();
  const { user } = useAuth();
  const enabled = useWeeklyGuideEnabled();
  const scope = [program?.tenantCode, user?.id, sessionId, params.get("schedule")].join("/");
  if (!enabled || !sessionId) return <p>이 강의에서 수업 알림을 사용할 수 없습니다.</p>;
  return <Guide key={scope} scope={scope} session={Number(sessionId)} />;
}
function Guide({ scope, session }: { scope: string; session: number }) {
  const [params, setParams] = useSearchParams();
  const { pathname, search, hash, state } = useLocation();
  const navigate = useNavigate();
  const schedule = params.get("schedule");
  const api = useMemo(() => reportApi(session, schedule), [session, schedule]);
  const queryKey = weeklyGuideQueryKeys.editor(scope);
  const client = useQueryClient();
  const query = useQuery({
    queryKey, retry: false, refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => {
      try {
        return { report: await api.read(signal), unavailable: null };
      } catch (cause) {
        const status = isAxiosError(cause) ? cause.response?.status : undefined;
        if (signal.aborted || (isAxiosError(cause) && cause.code !== "ERR_CANCELED" &&
          (status === undefined || status === 408 || status === 429 || status >= 500))) throw cause;
        // A definitive response replaces the cached report, including during later network failures.
        return { report: null, unavailable: { message: extractApiError(cause, "수업 알림을 열지 못했습니다."), forbidden: status === 403 } };
      }
    },
  });
  const report = query.data?.report;
  const unavailable = query.data?.unavailable;
  const [dirty, setDirty] = useState(false);
  const [showTutorial, setShowTutorial] = useState(false);
  // A history-state replacement for recipient checkboxes leaves the editor mounted.
  const staysInEditor = useCallback((to: To) => typeof to !== "string" && to.pathname === pathname
    && (to.search ?? "") === search && (to.hash ?? "") === hash, [pathname, search, hash]);
  useRouteLeaveGuard(dirty, staysInEditor, approveLeave);
  useEffect(() => {
    if (!dirty) return;
    const listener = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", listener); return () => window.removeEventListener("beforeunload", listener);
  }, [dirty]);
  const attendance = params.get("task") === "attendance";
  const mobile = pathname.startsWith("/workspace/mobile/");
  const rememberRecipients = useCallback((selected: Set<number>) => {
    const ids = [...selected];
    const previous: unknown = state?.weeklyEnrollments;
    if (state?.weeklyGuideScope === scope && Array.isArray(previous)
      && previous.length === ids.length && ids.every((id, index) => previous[index] === id)) return;
    void navigate({ pathname, search, hash }, { replace: true, preventScrollReset: true,
      state: { ...state, weeklyGuideScope: scope, weeklyEnrollments: ids } });
  }, [state, scope, pathname, search, hash, navigate]);
  const initialSelection = state?.weeklyGuideScope && state.weeklyGuideScope !== scope
    ? null : Array.isArray(state?.weeklyEnrollments) ? state.weeklyEnrollments : null;
  function changeTask(task: "attendance" | "report") {
    // BrowserRouter can replace the URL before the previous tab finishes rendering.
    const next = new URLSearchParams(window.location.search);
    const currentTask = next.get("task") === "attendance" ? "attendance" : "report";
    if (task === currentTask) return;
    next.set("task", task);
    setParams(next, { replace: true, state });
  }
  const suffix = schedule === null ? "" : "?schedule=" + encodeURIComponent(schedule);
  const back = mobile ? `/workspace/mobile/classes/${report?.lecture_id}/sessions/${session}${suffix}` : "../scores" + suffix;
  const historyPath = mobile ? "/workspace/mobile/message-log" : "/workspace/message/log";
  const gradePath = mobile ? `/workspace/mobile/scores/${session}${suffix}` : `/workspace/lectures/${report?.lecture_id}/sessions/${session}/scores${suffix}`;
  const rosterPath = mobile ? `/workspace/mobile/attendance/${session}${suffix}` : `/workspace/lectures/${report?.lecture_id}/sessions/${session}/attendance${suffix}`;
  return <div className={styles.guide}>
    {mobile && report && <Link to={back}>차시로 돌아가기</Link>}
    <div className={styles.heading}><h2>수업 알림</h2><details onToggle={event => setShowTutorial(event.currentTarget.open)}><summary>처음 사용하시나요? 안내 영상 보기</summary><p>수업 중에는 출석부를 체크하세요. 수업이 끝나면 주간 리포트에서 반 공통 안내와 학생별 피드백을 입력하고, 미리보기에서 받는 학생을 확인한 뒤 학부모에게 발송하세요.</p></details></div>
    {showTutorial && <GuideMedia media={tutorial} />}
    {query.isPending && <p role="status">담당 강의와 수강생을 확인하고 있습니다.</p>}
    {(query.isError || unavailable) && <div role="alert"><p>{unavailable?.message ?? (report
      ? "최신 수업 정보를 불러오지 못했습니다. 작성 중인 내용은 이 화면에 유지됩니다."
      : extractApiError(query.error, "수업 알림을 열지 못했습니다."))}</p>
      {unavailable?.forbidden && <p>학원 관리자에게 이 강의의 발송 담당자 지정을 요청하세요. 관리자는 이 화면 아래의 ‘이 강의의 발송 담당자 관리’에서 선생님을 선택할 수 있습니다.</p>}<Button onClick={() => void query.refetch()}>다시 확인</Button></div>}
    {report && <><div className={styles.tasks} role="group" aria-label="알림 선택">
      <button type="button" aria-pressed={attendance} onClick={() => changeTask("attendance")}>출결 안내</button>
      <button type="button" aria-pressed={!attendance} onClick={() => changeTask("report")}>주간 리포트</button>
    </div>
    {attendance ? <AttendanceGuide api={api} queryKey={queryKey} rosterPath={rosterPath} historyPath={historyPath} onDirty={setDirty} /> :
      <ReportEditor gradePath={gradePath} historyPath={historyPath} api={api} initial={report} onDirty={setDirty}
        onSave={async record => {
          await client.cancelQueries({ queryKey, exact: true });
          const current = client.setQueryData<typeof query.data>(queryKey, cached =>
            cached?.report && cached.report.version <= record.version ? { report: record, unavailable: null } : cached);
          return current?.report ?? record;
        }}
        initialSelection={initialSelection} onSelectionChange={rememberRecipients} />}
    {report.can_manage_grants && <GrantSettings api={api} queryKey={queryKey} />}</>}
  </div>;
}
