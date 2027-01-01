import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { fetchActiveExamCount } from "@admin/domains/exams/api/exams.api";
import { useMessagingInfo } from "@admin/domains/messages/hooks/useMessagingInfo";
import {
  arrivalOverviewForDay,
  fetchArrivalOverview,
  type ArrivalOverviewItem,
} from "@/shared/api/contracts/arrivalOverview";
import { useAcademyDay } from "@/shared/hooks/useAcademyDay";
import { useOperationalNotificationCounts } from "@/shared/hooks/useOperationalNotificationCounts";
import SchoolReportSummary from "@/shared/product/schoolReports/SchoolReportSummary";
import PaymentNotices from "@/shared/product/PaymentNotices";
import StaffNoticePanel from "@/shared/staff/board/StaffNoticePanel";
import DashboardAttendanceQr from "@/shared/ui/attendance/DashboardAttendanceQr";
import TodayAttendanceRoster from "@/shared/ui/attendance/TodayAttendanceRoster";
import { todaySummary } from "@/shared/api/contracts/todayAttendance";
import { Badge, Button, ICON } from "@/shared/ui/ds";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import { DomainLayout } from "@/shared/ui/layout";
import { ArrivalOperationsBoard } from "../components/ArrivalOperationsBoard";
import TodayClassesPanel from "../components/TodayClassesPanel";
import { adminDashboardQueryKeys } from "../queryKeys";
import { fetchTodayClasses } from "../todayClasses";
import styles from "./DashboardPage.module.css";

export default function DashboardPage() {
  const { day, dayLabel, time } = useAcademyDay();
  const classes = useQuery({
    queryKey: adminDashboardQueryKeys.todayClasses(day),
    queryFn: ({ signal }) => fetchTodayClasses(day, signal),
    refetchInterval: 60_000, refetchOnMount: "always", refetchOnWindowFocus: "always", retry: false,
  });
  const arrivals = useQuery({
    queryKey: arrivalOverviewForDay(day),
    queryFn: fetchArrivalOverview,
    staleTime: 20_000,
    refetchInterval: 30_000,
  });
  const lessons = classes.isSuccess ? classes.data : undefined;
  const [selection, setSelection] = useState<"all" | number | null>(null);
  const sessions = lessons?.map(row => row.session) ?? [];
  const summary = lessons && todaySummary(sessions);
  const selected = selection === "all" ? sessions : sessions.filter(s => s.id === selection);
  const overview = arrivals.isSuccess && arrivals.data.today === day ? arrivals.data : undefined;
  const today = overview?.items.filter(item => item.date === day);
  const metrics = [
    { label: "수업", count: lessons?.length, pending: classes.isPending },
    { label: "출결 미입력", count: summary?.missing, pending: classes.isPending, interactive: summary?.canOpen },
    { label: "보강 등원", count: today?.filter(item => item.source === "supplement").length, pending: arrivals.isPending },
    { label: "클리닉 등원", count: today?.filter(item => item.source === "clinic").length, pending: arrivals.isPending },
  ];

  const navigate = useNavigate();
  const openArrival = (item: ArrivalOverviewItem) => {
    if (item.source === "supplement" && item.lecture_id && item.session_id) {
      navigate(`/workspace/lectures/${item.lecture_id}/sessions/${item.session_id}/attendance`);
      return;
    }
    if (item.clinic_session_id) {
      navigate(`/workspace/clinic/operations?session=${item.clinic_session_id}`);
      return;
    }
    navigate("/workspace/clinic/bookings");
  };

  return (
    <DomainLayout title="대시보드" density="compact" headerActions={<DashboardAttendanceQr />}
      help={<p>학원 운영 현황을 한눈에 확인하세요. 수업과 등원은 오늘 일정이며, 성적 취합은 선택한 시험의 누적 현황입니다.</p>}>
      <div className={styles.dashboard}>
        <PaymentNotices />
        <section className={styles.brief} aria-label="오늘 일과">
          <div>
            <h2>오늘 일과</h2>
            <time dateTime={day}>{dayLabel}</time>
          </div>
          <dl>
            {metrics.map(({ label, count, pending, interactive }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{count == null ? <span>{pending ? "확인 중" : "확인 필요"}</span>
                  : interactive ? <button type="button" aria-label={`출결 미입력 ${count}건 보기`} onClick={() => setSelection("all")}>
                    {count}<small>건</small><ChevronRight size={ICON.sm} aria-hidden />
                  </button> : <>{count}<small>건</small></>}</dd>
              </div>
            ))}
          </dl>
        </section>
        <div className={styles.columns}>
          <div className={styles.summary}>
            <SchoolReportSummary key={day} />
            <PendingWork />
          </div>
          <div className={styles.schedule}>
            <TodayClassesPanel classes={classes} time={time} onRoster={setSelection} />
            <ArrivalOperationsBoard
              data={overview}
              loading={arrivals.isPending}
              error={arrivals.isError || (arrivals.isSuccess && !overview)}
              onRetry={() => void arrivals.refetch()}
              onNavigate={openArrival}
              onOpenSupplement={() => navigate("/workspace/lectures")}
              onOpenClinic={() => navigate("/workspace/clinic/bookings")}
            />
            <div className={styles.more}>
              <StaffNoticePanel />
              <MessagingActions />
            </div>
          </div>
        </div>
        {selection !== null && todaySummary(selected)?.canOpen && (
          <TodayAttendanceRoster date={day} sessions={selected} onClose={() => setSelection(null)}
            onRefresh={() => void classes.refetch()} />
        )}
      </div>
    </DomainLayout>
  );
}

function PendingWork() {
  const navigate = useNavigate();
  const work = useOperationalNotificationCounts();
  const exams = useQuery({
    queryKey: adminDashboardQueryKeys.exams,
    queryFn: fetchActiveExamCount,
    staleTime: 60_000,
  });
  const failed = (type: typeof work.failures[number]) => work.isError || work.failures.includes(type);
  const extraTasks = work.items.filter(({ type }) => !failed(type)
    && ["homework_review", "counsel", "registration_requests", "consult", "reports", "video_failed"].includes(type));
  const taskError = exams.isError || work.isError
    || work.failures.some(source => source !== "community" && !source.startsWith("arrivals_"));
  const tasks = [
    { label: "미답변 질문", count: work.counts.qnaPending, error: failed("qna"), pending: work.isLoading,
      action: "답변하기", route: "/workspace/community/qna" },
    { label: "제출 채점 대기", count: work.counts.recentSubmissions, error: failed("submissions"), pending: work.isLoading,
      action: "채점하기", route: "/workspace/results/submissions" },
    { label: "클리닉 승인 대기", count: work.counts.clinicPending, error: failed("clinic"), pending: work.isLoading,
      action: "예약 확인", route: "/workspace/clinic/bookings?focus=pending" },
    { label: "운영 중 시험", count: exams.data, error: exams.isError, pending: exams.isPending,
      action: "관리하기", route: "/workspace/exams" },
  ];
  return (
    <section className={styles.tasks} aria-labelledby="dashboard-task-title">
      <div className={styles.heading}>
        <h2 id="dashboard-task-title">오늘 처리할 일</h2>
        <FeatureHelp title="오늘 처리할 일 안내" ariaLabel="오늘 처리할 일 도움말" tone="admin">
          <p>아래 항목은 학생/학부모가 기다리고 있습니다. 이전에 접수된 미처리 건도 포함합니다.</p>
        </FeatureHelp>
      </div>
      {tasks.map(({ label, count, pending, error, action, route }) => (
        <button className={styles.row} key={label} type="button" onClick={() => navigate(route)}>
          <span>{label}</span>
          {pending ? <small>확인 중</small> : error || count == null ? <strong className={styles.failure}>확인 필요</strong>
            : <strong data-empty={count === 0}>{count}건</strong>}
          <span>{action}<ChevronRight size={ICON.sm} aria-hidden /></span>
        </button>
      ))}
      {extraTasks.length > 0 && (
        <nav className={styles.extra} aria-label="추가 대기 업무">
          {extraTasks.map(task => (
            <Link key={task.type} to={task.to}>{task.label} <strong>{task.count}건</strong></Link>
          ))}
        </nav>
      )}
      {taskError && <div className={styles.failure} role="alert">
        일부 업무 건수를 확인하지 못했습니다.
        <Button size="sm" intent="secondary" loading={work.isFetching || exams.isFetching} onClick={() => {
          if (exams.isError) void exams.refetch();
          void work.refetch();
        }}>다시 확인</Button>
      </div>}
    </section>
  );
}

function MessagingActions() {
  const navigate = useNavigate();
  const { data: info, isError, isPending, refetch, isFetching } = useMessagingInfo();
  const state = isPending ? "loading" : isError || !info ? "error" : info.alimtalk_available ? "ready" : "disconnected";
  const suspended = info?.custom_channel_status === "suspended";
  const title = {
    loading: "알림톡 상태 확인 중",
    error: "알림톡 상태를 확인하지 못했습니다",
    disconnected: suspended ? "우리 학원 채널 점검 필요" : "발송 준비를 확인해 주세요",
    ready: "알림톡 발송 가능",
  }[state];
  return (
    <section className={styles.messages} aria-label={title} data-status={state}>
      <div className={styles.heading}>
        <h2>{state === "ready" ? "카카오 알림톡" : title}</h2>
        {state === "ready" && <>
          <Badge tone="success" size="sm" variant="soft">정상</Badge>
          <FeatureHelp title={title} ariaLabel="알림톡 발송 안내" tone="admin" topic="send-message">
            <p>{info?.custom_channel_status === "active" ? "우리 학원 전용 채널" : "공용 안내 채널"}로 발송합니다.
              보낼 내용을 미리 확인하고, 결과는 발송 내역에서 확인하세요.</p>
          </FeatureHelp>
        </>}
      </div>
      {state === "disconnected" && suspended && <p>승인 양식 상태가 달라 전용 채널 발송이 중단됐습니다.</p>}
      <div className={styles.actions}>
        {state === "error" && <Button size="sm" loading={isFetching} onClick={() => void refetch()}>상태 다시 확인</Button>}
        {state === "ready" && <Button size="sm" intent="secondary"
          onClick={() => navigate("/workspace/students/home?compose=alimtalk")}>알림톡 보내기</Button>}
        <Button size="sm" intent="secondary" onClick={() => navigate("/workspace/message/log")}>발송 내역</Button>
        {state !== "ready" && <Button size="sm" intent="secondary"
          onClick={() => navigate("/workspace/message/settings")}>메시지 설정</Button>}
      </div>
    </section>
  );
}
