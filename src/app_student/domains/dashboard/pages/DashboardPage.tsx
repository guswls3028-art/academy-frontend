import actions from "./QuickActions.module.css";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import { CalendarDays, Camera, ListChecks, MessageSquareText, UserRoundPlus } from "lucide-react";
/* eslint-disable no-restricted-syntax */
/** 학생 홈은 오늘의 행동, 학부모 홈은 선택한 자녀의 현황을 보여 준다. */
import { useState, useEffect, useMemo, useRef, memo } from "react";
import type { CSSProperties, ReactNode } from "react";
import { Link, useSearchParams } from "react-router";
import HomeResumeVideo from "@student/domains/video/components/HomeResumeVideo";
import { useProgram } from "@/shared/program";
import { homeAttributes } from "@/shared/program/studentHome";
import home from "@/shared/program/studentHome.module.css";
import { currentApiTenantCode } from "@/shared/tenant";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import { hasLearningFeatures } from "@/shared/tenant/learningFeatures";
import { useAuthContext } from "@/auth/context/AuthContext";
import QrScanLink from "@student/shared/ui/attendance/QrScanLink";
import { Badge, Button } from "@/shared/ui/ds";
import { useFeesEnabled } from "@/shared/hooks/useFeesEnabled";
import { useStudentDashboard } from "../hooks/useStudentDashboard";
import type { StudentDashboardResponse } from "../api/dashboard.api";
import { useHomeSessions } from "@student/domains/sessions/hooks/useStudentSessions";
import { useMyGradeRows } from "@student/domains/grades/hooks/useMyGradesSummary";
import type { MyExamGradeSummary, MyHomeworkGradeSummary } from "@student/domains/grades/api/grades.api";
import { getExamPassStatus } from "@student/domains/grades/public/examPassStatus";
import { calculateHomeworkStats } from "@student/domains/grades/public/homeworkStats";
import { homeworkSubmissionHref } from "@student/domains/grades/public/homeworkSubmission";
import { useStudentExams } from "@student/domains/exams/hooks/useStudentExams";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { getTenantUserLocalItem } from "@/shared/utils/safeLocalStorage";
import { getStudentSupportSessionInfo } from "@/shared/auth/supportPreviewSession";
import {
  IconCalendar, IconGrade, IconExam, IconNotice,
  IconClipboard, IconClinic, IconFolder, IconChevronRight, IconCheck, IconBell, IconBoard,
} from "@student/shared/ui/icons/Icons";
import { formatYmd } from "@student/shared/utils/date";
import { useNotificationCounts } from "@student/domains/notifications/hooks/useNotificationCounts";
import type { NotificationCounts } from "@student/domains/notifications/api/notifications.api";
import type { StudentSession } from "@student/domains/sessions/api/sessions.api";
import { useWrongCompletionDisplay } from "@/shared/scoring/assessmentStatusDisplay";
import { learningDate, useLearningClock } from "@student/shared/hooks/useLearningClock";
import styles from "./DashboardPage.module.css";
import { StudentAssistant } from "../assistant/StudentAssistant";
import { ReviewAttendance } from "@student/domains/attendance/public/ReviewAttendance";
import todayStyles from "./StudentToday.module.css";

/* ============================================================================
 * 유틸
 * ========================================================================== */

function sessionToDate(s: StudentSession): Date | null {
  if (!s.date) return null;
  const date = new Date(`${s.date}T${s.start_time ?? "00:00:00"}+09:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatRemaining(ms: number): string {
  if (ms <= 0) return "곧 시작";
  const totalMin = Math.floor(ms / 60000);
  const days = Math.floor(totalMin / 1440);
  const hours = Math.floor((totalMin % 1440) / 60);
  const mins = totalMin % 60;
  if (days > 0) return `${days}일 ${hours}시간 후`;
  if (hours > 0) return `${hours}시간 ${mins}분 후`;
  return `${mins}분 후`;
}

function daysUntil(iso: string | null | undefined, now: number): number | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  const ms = Date.parse(learningDate(dt.getTime())) - Date.parse(learningDate(now));
  return Math.round(ms / (24 * 60 * 60 * 1000));
}

/* ============================================================================
 * 카운트다운 카드 — 다음 일정
 *  - 적응형 갱신: 5분 이내 30초, 그 외 60초
 *  - 페이지 백그라운드일 때 갱신 중지 (배터리 절약)
 * ========================================================================== */

const CountdownCard = memo(function CountdownCard({
  session, dt,
}: { session: StudentSession; dt: Date }) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let stopped = false;

    const tick = () => {
      if (stopped) return;
      const cur = new Date();
      setNow(cur);
      const remainingMs = dt.getTime() - cur.getTime();
      const nextDelay = remainingMs <= 0 ? 60_000 : remainingMs <= 5 * 60_000 ? 30_000 : 60_000;
      if (intervalId) clearInterval(intervalId);
      intervalId = setInterval(tick, nextDelay);
    };

    const start = () => {
      if (intervalId) clearInterval(intervalId);
      tick();
    };
    const stop = () => {
      if (intervalId) { clearInterval(intervalId); intervalId = null; }
    };

    const onVis = () => {
      if (document.visibilityState === "visible") start();
      else stop();
    };

    start();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVis);
      stop();
    };
  }, [dt]);

  const linkTo = session.type === "clinic" ? "/student/clinic" : `/student/sessions/${session.id}`;
  const isClinic = session.type === "clinic";
  const remainingMs = dt.getTime() - now.getTime();
  const isImminent = remainingMs > 0 && remainingMs <= 30 * 60_000;

  return (
    <Link
      to={linkTo}
      className={`${styles.countdownCard} ${isClinic ? styles.countdownCardClinic : ""}`}
      data-imminent={!isClinic && isImminent ? "true" : undefined}
    >
      <div className={styles.countdownInner}>
        <div className={styles.countdownIcon}>
          {isClinic
            ? <IconClinic />
            : <IconCalendar />}
        </div>
        <div className={styles.countdownCopy}>
          <div className={styles.countdownLabel}>다음 일정</div>
          <div className={styles.countdownTitle}>{session.title}</div>
          <div className={styles.countdownTimeText}>
            {formatYmd(session.date ?? null)}
            {session.schedule_label && ` · ${session.schedule_label}`}
            {session.start_time && ` ${session.start_time.slice(0, 5)}`}
          </div>
        </div>
        <div className={styles.countdownValue}>
          {formatRemaining(remainingMs)}
        </div>
      </div>
    </Link>
  );
});

/* ============================================================================
 * 앱 아이콘
 * ========================================================================== */

function QuickAction({
  to, state, icon, label, detail, badge, primary = false, wideOnMobile = false,
}: {
  to: string;
  state?: unknown;
  icon: ReactNode;
  label: string;
  detail: string;
  badge?: number;
  primary?: boolean;
  wideOnMobile?: boolean;
}) {
  return (
    <Link
      to={to}
      state={state}
      className={`${actions.quickAction} ${primary ? actions.quickActionPrimary : ""} ${wideOnMobile ? actions.quickActionWide : ""}`}
    >
      <span className={actions.quickActionIcon}>
        {icon}
      </span>
      <span className={actions.quickActionBody}>
        <span className={actions.quickActionLabel}>
          <span className={actions.quickActionLabelText}>{label}</span>
          {badge != null && badge > 0 && (
            <Badge variant="solid" tone="primary" size="xs" className={actions.quickActionBadge}>
              {badge}
            </Badge>
          )}
        </span>
        <span className={actions.quickActionDetail}>{detail}</span>
      </span>
      <IconChevronRight className={actions.quickActionChevron} />
    </Link>
  );
}

/* ============================================================================
 * 페이지
 * ========================================================================== */

export default function DashboardPage() {
  const [search] = useSearchParams();
  const { user } = useAuthContext();
  const { program } = useProgram();
  const learningHome = user?.tenantRole === "student" && hasLearningFeatures(program);
  const jswHome = learningHome && isJeongseongwon(program);
  const wrongCompletionOnly = useWrongCompletionDisplay();
  const feesEnabled = useFeesEnabled();
  const dashboardQ = useStudentDashboard();
  const sessionsQ = useHomeSessions();
  const gradesQ = useMyGradeRows({ reuseFreshData: true });
  const examsQ = useStudentExams({ include_upcoming: true });
  const notificationCountsQ = useNotificationCounts();
  const dashboard = dashboardQ.data;
  const dashLoading = dashboardQ.isPending;
  const dashError = dashboardQ.isError;
  const sessions = sessionsQ.data?.items;
  const sessionsLoading = sessionsQ.isPending;
  const sessionsError = sessionsQ.isError;
  const grades = gradesQ.data;
  const examsResp = examsQ.data;
  const notificationCounts = notificationCountsQ.data;
  const countsLoading = notificationCountsQ.isPending;
  const countsError = notificationCountsQ.isError;
  const todoDataError = dashError || gradesQ.isError || examsQ.isError || countsError;
  const todoDataPending = (dashLoading || gradesQ.isPending || examsQ.isPending || countsLoading) && !todoDataError;
  const isParent = user?.tenantRole === "parent";
  const [retrying, setRetrying] = useState(false);
  const queries = [dashboardQ, sessionsQ, gradesQ, examsQ, notificationCountsQ];
  const waitingForConnection = retrying && queries.some((query) => query.isPaused);
  const retryLabel = waitingForConnection ? "연결 대기 중" : retrying ? "다시 확인 중" : "다시 시도";

  async function retryFailedQueries() {
    setRetrying(true);
    try {
      await Promise.all(queries.filter((query) => query.isError).map((query) =>
        query.refetch({ cancelRefetch: false }),
      ));
    } finally {
      setRetrying(false);
    }
  }

  const now = useLearningClock();
  const today = learningDate(now);
  const [expandedDate, setExpandedDate] = useState<string | null>(null);
  const previousDay = useRef(today);
  const { refetch: refetchGrades } = gradesQ;
  const { refetch: refetchDashboard } = dashboardQ;
  const { refetch: refetchExams } = examsQ;
  const { refetch: refetchSessions } = sessionsQ;
  useEffect(() => {
    if (previousDay.current === today) return;
    previousDay.current = today;
    void refetchGrades();
    void refetchDashboard();
    void refetchExams();
    void refetchSessions();
  }, [today, refetchGrades, refetchDashboard, refetchExams, refetchSessions]);
  const todaySessions = useMemo<StudentSession[]>(() => {
    const dashboardSessions = dashboard?.today_sessions;
    if (dashboardSessions) {
      return dashboardSessions.map((s) => ({
        id: s.id,
        title: s.title,
        date: s.date,
        schedule_label: s.schedule_label,
        schedule_configured: s.schedule_configured,
        status: s.status,
        type: s.type ?? "session",
        start_time: s.start_time ?? null,
      }));
    }
    return (sessions ?? []).filter((s) => (s.date ?? "").slice(0, 10) === today);
  }, [dashboard?.today_sessions, sessions, today]);
  const orderedToday = useMemo(() => jswHome ? [...todaySessions].sort((a, b) =>
    (a.start_time || "99:99").localeCompare(b.start_time || "99:99")) : todaySessions, [jswHome, todaySessions]);

  const nextSession = useMemo(() => {
    if (!sessions?.length) return null;
    let best: { session: StudentSession; dt: Date } | null = null;
    for (const s of sessions) {
      const dt = sessionToDate(s);
      if (!dt || dt.getTime() <= now) continue;
      if (!best || dt.getTime() < best.dt.getTime()) best = { session: s, dt };
    }
    return best;
  }, [sessions, now]);

  /* ─── 오늘 할 일 항목 빌드 ─── */
  const failedExams = useMemo(
    () => (grades?.exams ?? []).filter((e) => (
      e.lecture_active !== false
      && e.learning_todo_eligible !== false
      && e.teacher_resolved !== true
      && e.submission_pending !== true
      && (wrongCompletionOnly
        ? e.correction_status === "PENDING"
        : (
        e.achievement === "FAIL"
        || e.achievement === "NOT_SUBMITTED"
        || (e.achievement == null && e.is_pass === false)
        ))
    )),
    [grades?.exams, wrongCompletionOnly],
  );
  const failedHomeworks = useMemo(
    () => (grades?.homeworks ?? []).filter((h) => (
      h.lecture_active !== false
      && h.learning_todo_eligible !== false
      && h.teacher_resolved !== true
      && (h.submission_state != null ? h.submission_state === "needs_submission" : (
        h.achievement === "FAIL"
        || h.achievement === "NOT_SUBMITTED"
        || (h.achievement == null && h.passed === false)
      ))
    )),
    [grades?.homeworks],
  );

  /* 응시 가능한 미제출 시험과 서버가 허용한 7일 이내 예정 시험. 성적 확인 항목과 중복 집계하지 않는다. */
  const upcomingExams = useMemo(() => {
    const items = examsResp?.items ?? [];
    const gradedIds = new Set((grades?.exams ?? [])
      .filter((e) => e.lecture_active !== false && e.learning_todo_eligible !== false)
      .map((e) => e.exam_id));
    return items
      .filter((e) => e.learning_todo_eligible !== false && e.online_allowed !== false && !gradedIds.has(e.id)
        && !e.has_result && !e.submission_pending
        && (!e.close_at || Date.parse(e.close_at) > now))
      .map((e) => ({ exam: e, d: daysUntil(e.open_at, now) }))
      .sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
  }, [examsResp, grades?.exams, now]);

  const clinicUpcoming = dashboard?.badges?.clinic_upcoming === true;
  const clinicCount = dashboard?.badges?.clinic_upcoming_count ?? (clinicUpcoming ? 1 : 0);
  const replyCount = countsError ? 0 : (notificationCounts?.qna ?? 0) + (notificationCounts?.counsel ?? 0);

  const todoCount =
    upcomingExams.length +
    failedHomeworks.length +
    failedExams.length +
    clinicCount + replyCount;

  /* 로딩 / 에러 — 주 데이터(dashboard) 또는 sessions 둘 다 로딩 중일 때만 스켈레톤 */
  if (dashLoading && sessionsLoading) {
    return (
      <div style={{ padding: "var(--stu-space-4) 0" }}>
        <p role="status" style={{ color: "var(--stu-text-muted)", marginBottom: 12 }}>
          {dashboardQ.isPaused || sessionsQ.isPaused
            ? "연결을 기다리고 있어요. 연결되면 학습 현황을 다시 확인해요."
            : "학습 현황을 확인하고 있어요."}
        </p>
        <div className="stu-skel" style={{ height: 80, borderRadius: "var(--stu-radius-md)" }} />
        <div className="stu-skel" style={{ height: 100, marginTop: 12, borderRadius: "var(--stu-radius-md)" }} />
        <div className="stu-skel" style={{ height: 120, marginTop: 12, borderRadius: "var(--stu-radius-md)" }} />
      </div>
    );
  }

  /* 둘 다 실패하면 복구 동작을 제공하고 한쪽만 실패하면 가능한 섹션을 노출한다. */
  if (dashError && sessionsError) {
    return (
      <div style={{ padding: "var(--stu-space-8) var(--stu-space-4)", textAlign: "center" }}>
        <div style={{ fontSize: 14, color: "var(--stu-text-muted)", marginBottom: "var(--stu-space-4)" }}>
          정보를 불러오지 못했어요.
        </div>
        <button
          type="button"
          disabled={retrying}
          onClick={() => void retryFailedQueries()}
          style={{
            padding: "10px 20px",
            borderRadius: "var(--stu-radius-md)",
            border: "1px solid var(--stu-border)",
            background: "var(--stu-surface)",
            color: "var(--stu-text)",
            fontWeight: 600,
            fontSize: 14,
            cursor: "pointer",
          }}
        >
          {retryLabel}
        </button>
      </div>
    );
  }

  const hasUrgentNotice = (dashboard?.notices ?? []).some((n) => n.is_urgent === true);
  const hasNotices = (dashboard?.notices?.length ?? 0) > 0;
  const learningStatus = (
    <LearningStatusCard gradesQ={gradesQ} sessionsQ={sessionsQ} now={now} wrongCompletionOnly={wrongCompletionOnly} />
  );
  const partialFailureBanner = todoDataError || sessionsError || retrying ? (
    <div className={`${styles.heroDone} ${styles.retryBanner}`} role={retrying ? "status" : "alert"}>
      <div className={styles.retryMessage}>
        <div className={styles.heroDoneTitle}>
          {waitingForConnection ? "연결되면 일부 정보를 다시 확인해요."
            : retrying ? "일부 정보를 다시 확인하고 있어요" : "일부 정보를 확인하지 못했어요"}
        </div>
        <div className={styles.heroDoneText}>확인이 필요한 항목만 다시 불러와요.</div>
      </div>
      <Button className={styles.retryButton} disabled={retrying} onClick={() => void retryFailedQueries()}>
        {retryLabel}
      </Button>
    </div>
  ) : null;

  if (isParent) {
    const selectedStudentId = getParentStudentId();
    const childName =
      user?.linkedStudents?.find((s) => s.id === selectedStudentId)?.name
      ?? "선택한 자녀";

    return (
      <>
        {partialFailureBanner}
      {hasLearningFeatures(program) && selectedStudentId && !getStudentSupportSessionInfo() && (
          <StudentAssistant key={selectedStudentId} parentName={childName} />
        )}
      <ParentDashboardView
        childName={childName}
        todaySessions={todaySessions}
        nextSession={nextSession}
        failedExams={failedExams}
        failedHomeworks={failedHomeworks}
        upcomingExams={upcomingExams}
        clinicUpcoming={clinicUpcoming}
        replyCount={replyCount}
        notificationCounts={notificationCounts}
        countsLoading={countsLoading}
        countsError={countsError}
        scheduleStatus={dashError ? "error" : dashLoading ? "pending" : "ready"}
        supportStatus={gradesQ.isError ? "error" : gradesQ.isPending ? "pending" : "ready"}
        summaryPending={todoDataPending || sessionsLoading}
        summaryError={todoDataError || sessionsError}
        todoCount={todoCount}
        clinicCount={clinicCount}
        learningStatus={learningStatus}
        notices={dashboard?.notices ?? []}
        hasUrgentNotice={hasUrgentNotice}
        hasNotices={hasNotices}
        tenantInfo={dashboard?.tenant_info ?? null}
        feesEnabled={feesEnabled}
        wrongCompletionOnly={wrongCompletionOnly}
      />
      </>
    );
  }

  if (search.get("view") === "learning") return (
    <div className={styles.page}>
      <Link to="/student/dashboard">홈으로</Link>
      {learningStatus}
    </div>
  );

  const firstHomework = failedHomeworks.find(row => homeworkSubmissionHref(row));
  const firstHref = firstHomework && homeworkSubmissionHref(firstHomework);
  const pendingReviews = (grades?.homeworks ?? []).filter(row =>
    row.lecture_active !== false && row.submission_state === "awaiting_review" && homeworkSubmissionHref(row));
  const lastSubmission = !getStudentSupportSessionInfo() && getTenantUserLocalItem("student-last-submitted-homework", user?.id);
  const submittedToday = pendingReviews.find(row => `${today}:${row.enrollment_id}:${row.homework_id}` === lastSubmission);
  const submitted = submittedToday ?? pendingReviews[0];
  const standardSchedule = !jswHome && todaySessions.length > 0 && (
    <section className={styles.section} aria-label="오늘 수업">
      <SectionLabel>오늘 수업</SectionLabel>
      <div className={styles.sessionList}>
        {todaySessions.slice(0, 3).map((s) => {
          const isClinic = s.type === "clinic";
          return (
            <Link
              key={`${s.type}:${s.id}`}
              to={isClinic ? "/student/clinic" : `/student/sessions/${s.id}`}
              className={`stu-panel stu-panel--pressable ${styles.sessionCard} ${isClinic ? "stu-panel--nav" : "stu-panel--action"}`}
            >
              <div className={`${styles.sessionIcon} ${isClinic ? styles.sessionIconClinic : ""}`}>
                {isClinic
                  ? <IconClinic />
                  : <IconCalendar />}
              </div>
              <div className={styles.sessionBody}>
                <div className={styles.sessionTitle}>
                  {s.title}
                  {s.start_time && <span className={styles.sessionTime}>{s.start_time.slice(0, 5)}</span>}
                </div>
                <div className="stu-muted">{s.schedule_configured && !s.date ? "수업일 미배정" :
                  [isClinic ? "오늘 클리닉" : "오늘 수업", s.schedule_label].filter(Boolean).join(" · ")}</div>
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
  const prompt = user?.tenantRole === "student" && !getStudentSupportSessionInfo()
    ? dashboard?.badges?.clinic_booking_prompt : undefined;
  const receipt = submitted && (
    <section className={todayStyles.homeReceipt} aria-label="제출 확인">
      <div className={todayStyles.actionLabel}>제출 완료</div>
      <h2>{submitted.title}</h2><p>선생님 확인 대기</p>
      <Link className={todayStyles.receiptLink} to={homeworkSubmissionHref(submitted)!}>
        {jswHome && submitted.is_weekly_omr ? "제출한 OMR 답안 보기" : "낸 파일 보기"}
      </Link>
      {pendingReviews.length > 1 && <Link to="/student/grades?view=homework">확인 대기 과제 {pendingReviews.length}건 보기</Link>}
    </section>
  );

  return (
    <div
      className={[home.home, styles.page, ...(jswHome ? [styles.academyHome, todayStyles.academyHome] : [])].join(" ")}
      {...homeAttributes(program?.ui_config?.student_home, currentApiTenantCode() === program?.tenantCode)}
    >
      {prompt && <Link className={todayStyles.bookingPrompt} to={`/student/clinic?session=${prompt.id}`}>
        선생님이 예약 확인을 요청했어요 · {prompt.date} {prompt.start} {prompt.title} <span aria-hidden="true">›</span>
      </Link>}
      <div className={todayStyles.todayHeading}>
        <div>
          <div className="flex items-center gap-2">
            <h1>{jswHome && user?.name ? `반가워요, ${user.name}님!` : "오늘"}</h1>
            <FeatureHelp tone="student" title="오늘 할 일 안내" ariaLabel="오늘 할 일 도움말" />
          </div>
          {learningHome && !gradesQ.isError && !gradesQ.isPending && failedHomeworks.length > 0 ? (
            <Link to={failedHomeworks.length === 1 && firstHref ? firstHref : "/student/grades?view=homework"} className={todayStyles.homeworkHint}>
              숙제 {failedHomeworks.length}개가 남았어요 <span aria-hidden="true">›</span>
            </Link>
          ) : <time dateTime={today}>{new Intl.DateTimeFormat("ko-KR", {
            timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "long",
          }).format(now)}</time>}
        </div>
        {user?.tenantRole === "student" && !getStudentSupportSessionInfo() && (
          <StudentAssistant key={user.id} study={{
            userId: user.id,
            homework: gradesQ.isError ? [] : failedHomeworks.map(row => {
              const href = homeworkSubmissionHref(row);
              return {
                title: row.title,
                detail: [href ? "과제 제출" : "과제 현황", row.lecture_title, row.session_title].filter(Boolean).join(" · "),
                to: href ?? "/student/grades?view=homework",
              };
            }),
            exams: gradesQ.isError || examsQ.isError ? [] : upcomingExams
              .filter(({ exam }) => !exam.open_at || Date.parse(exam.open_at) <= now)
              .map(({ exam }) => ({ title: exam.title, detail: "응시 가능", to: "/student/exams/" + exam.id })),
            loading: gradesQ.isFetching || examsQ.isFetching,
            paused: gradesQ.isPaused || examsQ.isPaused,
            failures: gradesQ.isError ? ["과제", "시험"] : examsQ.isError ? ["시험"] : [],
            refresh: () => {
              void refetchGrades({ cancelRefetch: false });
              void refetchExams({ cancelRefetch: false });
            },
          }} />
        )}
        <QrScanLink compact />
      </div>
      {partialFailureBanner}
      {hasUrgentNotice && (
        <UrgentNotice notices={(dashboard?.notices ?? []).filter((n) => n.is_urgent)} />
      )}

      {learningHome && (
        <>
          {standardSchedule}
          {jswHome && todaySessions.length > 0 && (
            <section className={todayStyles.todaySchedule} aria-label="오늘 수업">
              {orderedToday.slice(0, expandedDate === today ? undefined : 3).map(session => (
                <Link key={`${session.type}:${session.id}`} to={session.type === "clinic" ? "/student/clinic" : `/student/sessions/${session.id}`}>
                  <div>
                    <Badge variant="solid" tone={session.type !== "clinic" ? "danger" : session.status === "예약됨" ? "success" : "warning"} size="sm">
                      {session.type !== "clinic" ? "오늘 수업" : session.status === "예약됨" ? "클리닉 확정"
                        : session.status === "대기 중" ? "클리닉 대기" : "클리닉 확인"}
                    </Badge>
                    <strong>{session.title}</strong>
                  </div>
                  <span>{[
                    session.schedule_configured && !session.date ? "수업일 미배정" : formatYmd(session.date ?? null),
                    session.start_time?.slice(0, 5), session.schedule_label,
                  ].filter(Boolean).join(" · ")}</span>
                  <IconChevronRight aria-hidden="true" />
                </Link>
              ))}
              {orderedToday.length > 3 && <button className={todayStyles.moreSchedule} type="button"
                aria-expanded={expandedDate === today} onClick={() => setExpandedDate(expandedDate === today ? null : today)}>
                {expandedDate === today ? "일정 접기" : `오늘 일정 ${orderedToday.length - 3}건 더 보기`}
              </button>}
            </section>
          )}
          {!todaySessions.length && nextSession && <CountdownCard session={nextSession.session} dt={nextSession.dt} />}
          <ReviewAttendance exams={gradesQ.isError ? [] : grades?.exams ?? []} today={today} />
          <section className={styles.quickSection} aria-label="자주 쓰는 일">
            <div className={[home.shortcutGroup, jswHome ? actions.reviewShortcuts : actions.learningShortcuts].join(" ")}>
              <QuickAction to="/student/sessions" icon={jswHome ? <CalendarDays aria-hidden /> : <IconCalendar />} label="일정" detail="수업 일정 보기" />
              <QuickAction to="/student/qna" icon={jswHome ? <MessageSquareText aria-hidden /> : <IconBoard />} label="질의응답" detail="질문과 답변 보기"
                badge={countsLoading || countsError ? undefined : notificationCounts?.qna} />
              <QuickAction to="/student/clinic" icon={jswHome ? <UserRoundPlus aria-hidden /> : <IconClinic />} label="클리닉" detail="신청·예약 확인"
                badge={countsLoading || countsError ? undefined : notificationCounts?.clinic} />
            </div>
          </section>
        </>
      )}

      <section className={todayStyles.todayTasks} data-guide="dash-todo" aria-label="오늘 할 일">
        {(todoDataError || todoDataPending) && <h2 className={todayStyles.quietState}>
          {todoDataError ? "일부 할 일을 확인하지 못했어요" : "할 일을 확인하고 있어요"}
        </h2>}
        {!todoDataError && !todoDataPending && todoCount > 0 && (!firstHref || todoCount > 1) && <div className={todayStyles.taskOverview}>
          <h2>확인할 일이 있어요</h2><span>{todoCount}건</span>
        </div>}
        {firstHomework && firstHref && (
          <div className={todayStyles.homeAction}>
            <div className={todayStyles.actionLabel}>{learningHome ? "제출할 숙제" : "지금 할 일"}</div>
            <h2>{firstHomework.title}</h2>
            <p>{[firstHomework.lecture_title, firstHomework.session_title].filter(Boolean).join(" · ")}</p>
            <Link className={todayStyles.actionLink} to={firstHref}>
              {jswHome && firstHomework.is_weekly_omr
                ? <><ListChecks aria-hidden size={17} />OMR 답안 제출하기</>
                : <>{jswHome && <Camera aria-hidden size={17} />}사진 제출하기</>}
            </Link>
          </div>
        )}
        {todoCount > (failedHomeworks.length === 1 && firstHref ? 1 : 0) ? (
          <div className={`stu-panel ${styles.todoPanel}`}>
            {upcomingExams.length > 0 && (() => {
              const preview = upcomingExams.slice(0, 2).map((x) => x.exam.title);
              const nearest = upcomingExams[0];
              const dLabel = nearest && nearest.d != null
                ? (nearest.d < 0 ? "응시 가능" : nearest.d === 0 ? "오늘" : nearest.d === 1 ? "내일" : `D-${nearest.d}`)
                : "";
              const more = upcomingExams.length - 2 > 0 ? ` 외 ${upcomingExams.length - 2}건` : "";
              return (
                <TodoRow
                  to="/student/exams"
                  icon={<IconExam />}
                  iconBg="color-mix(in srgb, var(--stu-primary) 14%, var(--stu-surface-1))"
                  label={`확인할 시험 ${upcomingExams.length}건${dLabel ? ` · ${dLabel}` : ""}`}
                  labelColor="var(--stu-primary)"
                  detail={preview.join(", ") + more}
                />
              );
            })()}

            {replyCount > 0 && (() => {
              /* qna가 더 많으면 QnA 탭, 아니면 상담 탭으로 prefill */
              const qnaC = notificationCounts?.qna ?? 0;
              const counselC = notificationCounts?.counsel ?? 0;
              const prefillTab = qnaC >= counselC ? "qna" : "counsel";
              return (
                <TodoRow
                  to="/student/community"
                  state={{ tab: prefillTab }}
                  icon={<IconBell />}
                  iconBg="color-mix(in srgb, var(--stu-success) 14%, var(--stu-surface-1))"
                  label={`새 답변 ${replyCount}건`}
                  labelColor="var(--stu-success-text)"
                  detail="질문/상담에 선생님이 답변했어요"
                />
              );
            })()}

            {clinicUpcoming && (
              <TodoRow
                to="/student/clinic"
                icon={<IconClinic />}
                iconBg="color-mix(in srgb, var(--stu-primary) 16%, var(--stu-surface-1))"
                label={`클리닉 신청·예약 ${clinicCount}건`}
                labelColor="var(--stu-primary)"
              />
            )}

            {(failedHomeworks.length > 1 || (!firstHref && failedHomeworks.length > 0)) && (() => {
              const preview = failedHomeworks.slice(0, 2).map((h) => h.title);
              const more = failedHomeworks.length - 2 > 0 ? ` 외 ${failedHomeworks.length - 2}건` : "";
              return (
                <TodoRow
                  to={(failedHomeworks.length === 1 && homeworkSubmissionHref(failedHomeworks[0])) || "/student/grades?view=homework"}
                  icon={<IconClipboard />}
                  iconBg="var(--stu-warn-bg)"
                  label={`과제 제출 필요 ${failedHomeworks.length}건`}
                  labelColor="var(--stu-warn-text)"
                  detail={preview.join(", ") + more}
                />
              );
            })()}

            {failedExams.length > 0 && (() => {
              const preview = failedExams.slice(0, 2).map((e) => e.title);
              const more = failedExams.length - 2 > 0 ? ` 외 ${failedExams.length - 2}건` : "";
              return (
                <TodoRow
                  to="/student/grades"
                  icon={<IconExam />}
                  iconBg="var(--stu-danger-bg)"
                  label={`${wrongCompletionOnly ? "오답 미완료" : "시험 확인 필요"} ${failedExams.length}건`}
                  labelColor="var(--stu-danger-text)"
                  detail={preview.join(", ") + more}
                />
              );
            })()}
          </div>
        ) : todoDataError && !learningHome ? (
          <div className={styles.heroDone} role="alert">
            <div>
              <div className={styles.heroDoneTitle}>할 일 조회를 완료하지 못했어요</div>
              <div className={styles.heroDoneText}>빈 상태로 단정하지 않고 다시 조회를 기다립니다.</div>
            </div>
          </div>
        ) : todoDataPending && !learningHome ? (
          <div className={styles.heroDone} role="status">
            <div>
              <div className={styles.heroDoneTitle}>알림을 확인하고 있어요</div>
              <div className={styles.heroDoneText}>조회가 끝난 뒤 오늘 할 일을 정확히 보여 드립니다.</div>
            </div>
          </div>
        ) : !todoDataPending && !todoDataError && !firstHref && !submitted && !todoCount ? (
          <h2 className={todayStyles.quietState}>오늘은 급한 일이 없어요</h2>
        ) : null}
      </section>
      {learningHome && learningStatus}
      {submittedToday && receipt}
      <HomeResumeVideo />
      {!submittedToday && receipt}
      {!learningHome && !todaySessions.length && nextSession && <CountdownCard session={nextSession.session} dt={nextSession.dt} />}

      {!learningHome && standardSchedule}

      {!hasUrgentNotice && <section className={styles.section} aria-label="학원 소식">
        <SectionLabel>학원 소식</SectionLabel>
        <NoticeStrip notices={dashboard?.notices ?? []} hasNotices={hasNotices} />
      </section>}
      <details className={todayStyles.otherActions}>
        <summary>{learningHome ? "전체 바로가기" : "자주 쓰는 일"}</summary>
        <div className={`${styles.quickGrid} ${todayStyles.shortcutGrid} ${home.shortcutGroup}`}>
          <QuickAction to="/student/submit/assignment" icon={<IconClipboard />} label="과제 사진 제출" detail="사진 찍기·앨범에서 선택" wideOnMobile />
          <QuickAction to="/student/submit" icon={<IconFolder />} label="자료 제출·확인" detail="과제·성적표·설문" wideOnMobile />
          <QuickAction to="/student/qna" icon={<IconBoard />} state={{ openQnaForm: true }} label="질문하기" detail="선생님께 질문" />
          <QuickAction to="/student/community" icon={<IconBell />}
            state={{ tab: (notificationCounts?.counsel ?? 0) > (notificationCounts?.qna ?? 0) ? "counsel" : "qna" }}
            label="답변 보기" detail={countsLoading ? "확인 중" : countsError ? "확인 실패" : "답변 확인"}
            badge={countsLoading || countsError ? undefined : replyCount} />
          <QuickAction to="/student/clinic" icon={<IconClinic />} label="클리닉" detail="예약·일정"
            badge={countsLoading || countsError ? undefined : notificationCounts?.clinic} />
          <QuickAction to="/student/grades" icon={<IconGrade />} label="성적" detail="시험·과제 결과"
            badge={countsLoading || countsError ? undefined : notificationCounts?.grade} />
          <QuickAction to="/student/community?tab=materials" icon={<IconFolder />} label="자료실" detail="수업 자료 받기" />
          <QuickAction to="/student/community?tab=board" icon={<IconBoard />} label="게시판" detail="학원 게시글 보기" />
          <QuickAction to="/student/idcard" icon={<IconClinic />}
            label={wrongCompletionOnly ? "오답 상태 카드" : "클리닉 패스카드"} detail="선생님께 상태 보여 드리기" />
        </div>
      </details>
      {dashboard?.tenant_info && <AcademyContact tenantInfo={dashboard.tenant_info} />}
    </div>
  );
}

/* ============================================================================
 * 학부모 홈 — 자녀 상태 요약
 * ========================================================================== */

type ParentUpcomingExam = {
  exam: { title: string };
  d: number | null;
};

type ParentMetricStatus = "pending" | "error" | "ready";

type ParentDashboardViewProps = {
  childName: string;
  todaySessions: StudentSession[];
  nextSession: { session: StudentSession; dt: Date } | null;
  failedExams: MyExamGradeSummary[];
  failedHomeworks: MyHomeworkGradeSummary[];
  upcomingExams: ParentUpcomingExam[];
  clinicUpcoming: boolean;
  replyCount: number;
  notificationCounts: NotificationCounts | undefined;
  countsLoading: boolean;
  countsError: boolean;
  scheduleStatus: ParentMetricStatus;
  supportStatus: ParentMetricStatus;
  summaryPending: boolean;
  summaryError: boolean;
  todoCount: number;
  clinicCount: number;
  learningStatus: ReactNode;
  notices: Array<{ id: number; title: string; created_at: string | null; is_urgent?: boolean }>;
  hasUrgentNotice: boolean;
  hasNotices: boolean;
  tenantInfo: StudentDashboardResponse["tenant_info"] | null;
  feesEnabled: boolean;
  wrongCompletionOnly: boolean;
};

function ParentDashboardView({
  childName,
  todaySessions,
  nextSession,
  failedExams,
  failedHomeworks,
  upcomingExams,
  clinicUpcoming,
  replyCount,
  notificationCounts,
  countsLoading,
  countsError,
  scheduleStatus,
  supportStatus,
  summaryPending,
  summaryError,
  todoCount,
  clinicCount,
  learningStatus,
  notices,
  hasUrgentNotice,
  hasNotices,
  tenantInfo,
  feesEnabled,
  wrongCompletionOnly,
}: ParentDashboardViewProps) {
  const { program } = useProgram();
  const supportCount = failedExams.length + failedHomeworks.length;
  const attentionCount = todoCount;
  const qnaC = notificationCounts?.qna ?? 0;
  const counselC = notificationCounts?.counsel ?? 0;
  const answerTab = qnaC >= counselC ? "qna" : "counsel";

  return (
    <div
      className={`${styles.page} ${home.home}`}
      {...homeAttributes(program?.ui_config?.student_home, currentApiTenantCode() === program?.tenantCode)}
    >
      {hasUrgentNotice && (
        <UrgentNotice notices={notices.filter((n) => n.is_urgent)} />
      )}

      <section className={styles.parentHero} aria-label="우리 아이 요약">
        <div className={styles.parentHeroTop}>
          <div>
            <div className={styles.heroEyebrow}>우리 아이 요약</div>
            <h2 className={styles.parentHeroTitle}>
              {childName} 상태를 한눈에 볼게요
            </h2>
            <p className={styles.heroDescription}>
              일정, 답변, 성적, 출결처럼 학부모님이 바로 확인할 항목만 모았습니다.
            </p>
          </div>
          <div className={styles.heroPill}>
            {summaryError ? "확인 필요" : summaryPending ? "확인 중" : attentionCount > 0 ? `${attentionCount}건` : "정리됨"}
          </div>
        </div>

        <div className={styles.parentSummaryGrid}>
          <ParentMetric
            label="선생님 답변"
            value={replyCount}
            unit="건"
            status={countsError ? "error" : countsLoading ? "pending" : "ready"}
            tone={replyCount > 0 ? "primary" : "neutral"}
          />
          <ParentMetric
            label="오늘 일정"
            value={todaySessions.length}
            unit="개"
            status={scheduleStatus}
            tone={todaySessions.length > 0 ? "primary" : "neutral"}
          />
          <ParentMetric
            label="보충 필요"
            value={supportCount}
            unit="건"
            status={supportStatus}
            tone={supportCount > 0 ? "warn" : "neutral"}
          />
        </div>
      </section>

      <section className={styles.quickSection} aria-label="학부모 주요 확인">
        <div className={styles.sectionLabel}>바로 확인</div>
        <div className={`${styles.quickGrid} ${home.shortcutGroup}`}>
          <QuickAction to="/student/submit" icon={<IconClipboard />} label="자료 제출·확인" detail="자녀의 과제·성적표·설문" wideOnMobile />
          <QuickAction
            to="/student/qna"
            state={{ openQnaForm: true }}
            icon={<IconBoard />}
            label="질문하기"
            detail="선생님께 바로 질문"
            primary
          />
          <QuickAction
            to="/student/community"
            state={{ tab: answerTab }}
            icon={<IconBell />}
            label="내 질문·답변"
            detail={countsLoading ? "확인 중" : countsError ? "확인 실패" : "질문·상담 확인"}
            badge={!countsLoading && !countsError ? replyCount : undefined}
          />
          <QuickAction
            to="/student/grades"
            icon={<IconGrade />}
            label="성적"
            detail={countsLoading ? "알림 확인 중" : countsError ? "알림 확인 실패" : "시험·과제"}
            badge={!countsLoading && !countsError ? notificationCounts?.grade : undefined}
          />
          <QuickAction
            to="/student/attendance"
            icon={<IconCheck />}
            label="출결"
            detail="최근 출결"
          />
          <QuickAction
            to="/student/sessions"
            icon={<IconCalendar />}
            label="일정"
            detail="수업 일정"
          />
          <QuickAction
            to="/student/clinic"
            icon={<IconClinic />}
            label="클리닉"
            detail={countsLoading ? "알림 확인 중" : countsError ? "알림 확인 실패" : "예약·보충"}
            badge={!countsLoading && !countsError ? notificationCounts?.clinic : undefined}
          />
          <QuickAction
            to={feesEnabled ? "/student/fees" : "/student/notices"}
            icon={feesEnabled ? <IconClipboard /> : <IconNotice />}
            label={feesEnabled ? "수납/결제" : "공지"}
            detail={feesEnabled ? "청구·납부" : "학원 소식"}
          />
        </div>
      </section>

      <section className={styles.section}>
        <SectionLabel>지금 볼 것</SectionLabel>
        <div className={`stu-panel ${styles.parentWatchPanel}`}>
          {replyCount > 0 && (
            <TodoRow
              to="/student/community"
              state={{ tab: answerTab }}
              icon={<IconBell />}
              iconBg="color-mix(in srgb, var(--stu-primary) 14%, var(--stu-surface-1))"
              label={`선생님 답변 ${replyCount}건`}
              labelColor="var(--stu-primary)"
              detail="새 답변을 확인해 주세요"
            />
          )}
          {upcomingExams.length > 0 && (() => {
            const nearest = upcomingExams[0];
            const dLabel = nearest?.d != null && nearest.d < 0 ? "응시 가능" : nearest?.d === 0 ? "오늘" : nearest?.d === 1 ? "내일" : nearest?.d != null ? `D-${nearest.d}` : "";
            return (
              <TodoRow
                to="/student/exams"
                icon={<IconExam />}
                iconBg="color-mix(in srgb, var(--stu-primary) 12%, var(--stu-surface-1))"
                label={`확인할 시험 ${upcomingExams.length}건${dLabel ? ` · ${dLabel}` : ""}`}
                labelColor="var(--stu-primary)"
                detail={nearest?.exam.title ?? "시험 일정을 확인해 주세요"}
              />
            );
          })()}
          {supportCount > 0 && (
            <TodoRow
              to="/student/grades"
              icon={<IconGrade />}
              iconBg="var(--stu-warn-bg)"
              label={`${wrongCompletionOnly ? "오답·과제 확인" : "보충 확인"} ${supportCount}건`}
              labelColor="var(--stu-warn-text)"
              detail={wrongCompletionOnly ? "오답 미완료와 과제 미완료를 확인해 주세요" : "미통과 시험·과제를 확인해 주세요"}
            />
          )}
          {clinicUpcoming && (
            <TodoRow
              to="/student/clinic"
              icon={<IconClinic />}
              iconBg="color-mix(in srgb, var(--stu-success) 14%, var(--stu-surface-1))"
              label={`클리닉 신청·예약 ${clinicCount}건`}
              labelColor="var(--stu-success-text)"
              detail="보충 일정과 상태를 확인해 주세요"
            />
          )}
          {summaryPending || summaryError ? (
            <div className={styles.parentAllClear} role={summaryError ? "alert" : "status"}>
              <div>
                <div className={styles.heroDoneTitle}>{summaryError ? "확인 항목을 모두 불러오지 못했어요" : "확인 항목을 불러오고 있어요"}</div>
                <div className={styles.heroDoneText}>{summaryError ? "빈 상태로 단정하지 않고 재시도를 기다립니다." : "조회가 끝나면 정확한 확인 항목을 보여 드립니다."}</div>
              </div>
            </div>
          ) : attentionCount === 0 ? (
            <div className={styles.parentAllClear}>
              <div className={styles.heroDoneIcon}>
                <IconCheck />
              </div>
              <div>
                <div className={styles.heroDoneTitle}>큰 변동은 없어요</div>
                <div className={styles.heroDoneText}>일정과 공지만 가볍게 확인하면 됩니다.</div>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      {nextSession && (
        <section className={styles.section}>
          <SectionLabel>다음 일정</SectionLabel>
          <CountdownCard session={nextSession.session} dt={nextSession.dt} />
        </section>
      )}

      {learningStatus}

      {!hasUrgentNotice && (
        <NoticeStrip notices={notices} hasNotices={hasNotices} />
      )}

      {tenantInfo && <AcademyContact tenantInfo={tenantInfo} />}
    </div>
  );
}

function ParentMetric({
  label,
  value,
  unit,
  status,
  tone,
}: {
  label: string;
  value: number;
  unit: string;
  status: ParentMetricStatus;
  tone: "primary" | "warn" | "neutral";
}) {
  return (
    <div className={styles.parentMetric} data-tone={tone}>
      <div className={styles.parentMetricValue}>
        {status === "error" ? "확인 필요" : status === "pending" ? "확인 중" : <>{value}<span>{unit}</span></>}
      </div>
      <div className={styles.parentMetricLabel}>{label}</div>
    </div>
  );
}

/* ============================================================================
 * 학습 현황 — 조회별 상태와 집계 범위를 유지하며 상세 내역으로 연결
 * ========================================================================== */

function LearningStatusCard({
  gradesQ,
  sessionsQ,
  now,
  wrongCompletionOnly,
}: {
  gradesQ: ReturnType<typeof useMyGradeRows>;
  sessionsQ: ReturnType<typeof useHomeSessions>;
  now: number;
  wrongCompletionOnly: boolean;
}) {
  const grades = gradesQ.data;
  const sessions = sessionsQ.data?.items;
  const today = learningDate(now);
  const cutoff = learningDate(now - 27 * 24 * 60 * 60 * 1000);
  /* 오늘을 포함한 한국 날짜 28일. 수업 목록에는 클리닉도 포함된다. */
  const recentSessionCount = useMemo(() => {
    if (!sessions?.length) return 0;
    return sessions.filter((s) => s.date && s.date >= cutoff && s.date <= today).length;
  }, [sessions, cutoff, today]);

  const homework = calculateHomeworkStats(grades?.homeworks ?? []);
  const inspectionCount = grades?.homeworks.filter(row => row.practice_inspection).length ?? 0;
  const hwCount = homework?.total ?? 0;
  const hwRate = (wrongCompletionOnly ? homework?.completionRate : homework?.passRate) ?? null;

  /* 시험 합격률 (점수 평균 대신 합격/총합 비율) */
  const examJudgments = grades?.exams.map((exam) => getExamPassStatus(exam, wrongCompletionOnly)) ?? [];
  const examTotal = examJudgments.filter((status) => status != null).length;
  const examPassed = examJudgments.filter((status) => status === true).length;
  const examRate = examTotal > 0 ? Math.round((examPassed / examTotal) * 100) : null;

  const gradesError = gradesQ.isError;
  const sessionsError = sessionsQ.isError;
  const gradesPending = gradesQ.isPending;
  const sessionsPending = sessionsQ.isPending;
  const hasError = gradesError || sessionsError;
  const hasPending = gradesPending || sessionsPending;
  const hasData = sessionsQ.data?.hasAnySessions || hwCount > 0 || (grades?.exams.length ?? 0) > 0;
  const retrying = (gradesError && gradesQ.isFetching) || (sessionsError && sessionsQ.isFetching);
  const placeholder = (error: boolean, pending: boolean, empty: string) => error ? "확인 필요" : pending ? "확인 중" : empty;

  /* 컬러 임계값 완화: 70% 이상 녹색, 그 외 회색. 빨강 제거. */
  const tone = (rate: number | null): string => {
    if (rate == null) return "var(--stu-text)";
    if (rate >= 70) return "var(--stu-success-text, #15803d)";
    return "var(--stu-text)";
  };

  return (
    <section className={`stu-panel ${styles.surface}`} aria-label="학습 현황">
      <div className={styles.surfaceHeader}>
        <div className={styles.surfaceEyebrow}>학습 현황</div>
        <span className={styles.surfaceMeta}>항목을 누르면 상세 내역</span>
      </div>
      <div className={styles.statGrid}>
        <Stat to="/student/sessions" label="수업·클리닉" scope="최근 4주 일정"
          value={sessionsError || sessionsPending ? null : recentSessionCount} unit="회"
          placeholder={placeholder(sessionsError, sessionsPending, "기록 없음")} tone="var(--stu-text)" />
        <Divider />
        <Stat to="/student/grades?view=homework" label={wrongCompletionOnly ? "과제 완료" : "과제 통과"}
          scope={wrongCompletionOnly ? "전체 과제" : "전체 판정 결과"}
          value={gradesError || gradesPending ? null : hwRate} unit="%"
          placeholder={placeholder(gradesError, gradesPending, hwCount > 0 ? "결과 대기" : "기록 없음")} tone={tone(hwRate)} />
        <Divider />
        <Stat to="/student/grades" label={wrongCompletionOnly ? "오답 완료" : "시험 합격"} scope="전체 판정 결과"
          value={gradesError || gradesPending ? null : examRate} unit="%"
          placeholder={placeholder(gradesError, gradesPending, (grades?.exams.length ?? 0) > 0 ? "결과 대기" : "기록 없음")} tone={tone(examRate)} />
      </div>
      {!gradesError && !gradesPending && inspectionCount > 0 && (
        <Link className="stu-cta-link" to="/student/grades?view=homework&homework_status=inspection">
          과제 검사 결과 {inspectionCount}건 보기
        </Link>
      )}
      {hasError ? (
        <div className={styles.learningFeedback} role="alert">
          <span>{gradesError && sessionsError ? "학습 현황을" : gradesError ? "성적을" : "일정을"} 불러오지 못했어요.</span>
          <button type="button" disabled={retrying} onClick={() => {
            if (gradesError) void gradesQ.refetch();
            if (sessionsError) void sessionsQ.refetch();
          }}>{retrying ? "다시 확인 중" : "다시 시도"}</button>
        </div>
      ) : hasPending ? (
        <div className={styles.learningFeedback} role="status">학습 현황을 확인하고 있어요.</div>
      ) : !hasData ? (
        <div className={styles.learningEmpty}>
          <div className={styles.learningEmptyIcon}>
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
              <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/>
              <path d="M9 7h6M9 11h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" opacity="0.5"/>
            </svg>
          </div>
          <div>
            <div className={styles.learningEmptyTitle}>
              아직 학습 기록이 없어요
            </div>
            <div className={styles.learningEmptyText}>
              수업에 참여하면 현황이 여기에 표시돼요
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function Stat({ to, label, scope, value, unit, tone, placeholder }: {
  to: string; label: string; scope: string; value: number | null; unit: string; tone: string; placeholder: string;
}) {
  return (
    <Link to={to} className={styles.stat}>
      <span className={styles.statLabel}>{label}</span>
      <div>
        <span className={value == null ? styles.statPlaceholder : styles.statValue} style={{ "--stat-tone": tone } as CSSProperties}>
          {value != null ? value : placeholder}
        </span>
        {value != null && <span className={styles.statUnit}>{unit}</span>}
      </div>
      <span className={styles.statScope}>{scope}<IconChevronRight /></span>
    </Link>
  );
}

function Divider() {
  return <div className={styles.statDivider} />;
}

/* ============================================================================
 * 공지 / 할 일 / 학원문의 보조 컴포넌트
 * ========================================================================== */

function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div className={styles.sectionLabel}>
      {children}
    </div>
  );
}

function TodoRow({ to, state, icon, iconBg, label, labelColor, detail }: {
  to: string; state?: unknown; icon: ReactNode; iconBg: string;
  label: string; labelColor: string; detail?: string;
}) {
  return (
    <Link
      to={to}
      state={state}
      className={styles.todoRow}
    >
      <div className={styles.rowIcon} style={{ background: iconBg, color: labelColor }}>
        {icon}
      </div>
      <div className={styles.rowBody}>
        <div className={styles.rowTitle} style={{ color: labelColor }}>{label}</div>
        {detail && (
          <div className={styles.rowDetail}>
            {detail}
          </div>
        )}
      </div>
      <IconChevronRight className={styles.rowChevron} />
    </Link>
  );
}

function UrgentNotice({ notices }: { notices: Array<{ id: number; title: string; created_at: string | null }> }) {
  const top = notices[0];
  const more = notices.length - 1;
  if (!top) return null;
  return (
    <Link to="/student/notices" className={styles.urgentNotice}>
      <span className={styles.urgentBadge}>긴급</span>
      <div className={styles.urgentBody}>
        <div className={styles.urgentTitle}>{top.title}</div>
        {more > 0 && (
          <div className={styles.urgentMore}>외 {more}건의 긴급 공지</div>
        )}
      </div>
      <IconChevronRight className={styles.rowChevron} />
    </Link>
  );
}

function NoticeStrip({
  notices, hasNotices,
}: {
  notices: Array<{ id: number; title: string; created_at: string | null }>; hasNotices: boolean;
}) {
  const top = notices[0];
  const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
  const isNew = top?.created_at != null
    && (Date.now() - new Date(top.created_at).getTime()) < SEVEN_DAYS_MS;

  return (
    <Link to="/student/notices" className={styles.noticeStrip}>
      <div className={styles.noticeIcon}>
        <IconNotice />
      </div>
      <div className={styles.noticeBody}>
        <div className={styles.surfaceEyebrow}>공지사항</div>
        <div className={styles.noticeTitle}>
          {isNew && (
            <span className={styles.noticeNew}>NEW</span>
          )}
          {hasNotices && top ? top.title : "최신 공지를 확인하세요"}
        </div>
      </div>
      {notices.length > 0 && (
        <span className={styles.noticeCount}>{notices.length}</span>
      )}
      <IconChevronRight className={styles.noticeChevron} />
    </Link>
  );
}

function AcademyContact({
  tenantInfo,
}: {
  tenantInfo: NonNullable<import("../api/dashboard.api").StudentDashboardResponse["tenant_info"]>;
}) {
  const academies = tenantInfo.academies?.length
    ? tenantInfo.academies
    : [{ name: tenantInfo.name || "학원", phone: tenantInfo.headquarters_phone || tenantInfo.phone || "" }];

  /* 학원문의는 "전화 거는 행위"가 핵심. phone 없는 분점은 카드에서 제외. */
  const contactable = academies.filter((a) => (a.phone || "").trim() !== "");
  if (contactable.length === 0) return null;

  /* 단일 분점 — 1행 압축 */
  if (contactable.length === 1) {
    const a = contactable[0]!;
    return (
      <a
        href={`tel:${a.phone.replace(/\D/g, "")}`}
        className={styles.contactCard}
      >
        <div className={styles.contactIcon}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
          </svg>
        </div>
        <div className={styles.contactBody}>
          <div className={styles.surfaceEyebrow}>학원문의</div>
          <div className={styles.contactTitle}>
            {a.name || "학원"} · <span className={styles.contactPhone}>{a.phone}</span>
          </div>
        </div>
      </a>
    );
  }

  /* 다중 분점 — 카드형 */
  return (
    <section className={`${styles.contactCard} ${styles.contactMulti}`}>
      <div className={styles.surfaceEyebrow}>학원문의</div>
      <div className={styles.contactRows}>
        {contactable.map((a, i) => (
          <div key={i} className={styles.contactRow}>
            <span className={styles.contactName}>{a.name || "학원"}</span>
            {a.phone && (
              <a href={`tel:${a.phone.replace(/\D/g, "")}`} className={styles.contactPhone}>
                {a.phone}
              </a>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
