import { useState } from "react";
import { Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import { academyDate, addDaysLocal, shortDateWeekday } from "@/shared/utils/localDate";
import type { TeacherTaskScope } from "@teacher/shared/hooks/useTeacherTaskScope";
import { useAcademyDay } from "@/shared/hooks/useAcademyDay";
import { useTeacherPendingCounts } from "@teacher/shared/hooks/useTeacherPendingCounts";
import { TEACHER_PENDING_ROUTES } from "@teacher/domains/notifications/public/agent";
import { fetchTodaySessions, teacherTodayQueryKeys, todaySessionEntries } from "@teacher/domains/today/public/agent";
import { todaySummary } from "@/shared/api/contracts/todayAttendance";
import TodayAttendanceRoster from "@/shared/ui/attendance/TodayAttendanceRoster";
import { agentKey, roster } from "../agentApi";
import { Retry } from "./SelectTarget";
import s from "./TeacherAgentPage.module.css";

function validDay(day?: string) {
  return !!day && /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) && addDaysLocal(day, 0) === day;
}

export function AgentRoster({ scope, initial }: { scope: TeacherTaskScope; initial?: string }) {
  const [day, setDay] = useState(() => initial && validDay(initial) ? initial : "");
  const { data, isFetching, isError, refetch } = useQuery({
    queryKey: agentKey(scope, "roster", day), queryFn: ({ signal }) => roster(scope, day, signal),
    enabled: validDay(day), retry: false, gcTime: 0,
  });
  return <div className={s.stack}>
    <h2>{validDay(day) ? shortDateWeekday(day) + " 클리닉 예약 명단" : "언제 예약한 학생을 볼까요?"}</h2>
    <div className={s.actions}>
      <input aria-label="클리닉 날짜" type="date" className={s.input} value={day} onChange={event => setDay(event.target.value)} />
      <button className={s.secondary} onClick={() => setDay(academyDate())}>오늘</button>
      <button className={s.secondary} onClick={() => setDay(addDaysLocal(academyDate(), 1))}>내일</button>
    </div>
    {validDay(day) && (isFetching ? <p role="status">예약 명단을 확인하고 있습니다…</p>
      : isError || !data ? <Retry retry={() => void refetch()}>예약 명단을 모두 확인하지 못했습니다.</Retry>
      : !data.length ? <p role="status">이날 확정된 예약이 없습니다.</p>
      : <>
        <div className={s.row}>
          <b role="status">확정 예약 {data.length}건</b>
          <button className={s.link} onClick={() => void refetch()}>새로고침</button>
        </div>
        <table className={s.table} aria-label="클리닉 예약 명단">
          <thead><tr><th>시간</th><th>학생</th><th>수업·장소</th></tr></thead>
          <tbody>{data.map(row => <tr key={row.id}>
            <td>{row.booking_start_date && row.booking_start_date !== day && <small>{shortDateWeekday(row.booking_start_date)}</small>}
              {(row.booking_start_time || row.session_start_time)?.slice(0, 5) || "미정"}
              {row.booking_end_time && <small>~ {row.booking_end_time.slice(0, 5)}</small>}</td>
            <td>{row.student_name || row.enrollment_name || "이름 미확인"}<small>{row.lecture_title}</small></td>
            <td>{row.session_title || "클리닉"}<small>{row.session_location}</small></td>
          </tr>)}</tbody>
        </table>
        <p className={s.hint}>수업일 기준입니다. 같은 학생이 여러 시간에 예약하면 각각 표시합니다.</p>
      </>)}
    <Link className={s.link} to="/workspace/mobile/clinic">클리닉 예약 관리</Link>
  </div>;
}

export function AgentToday() {
  const { day, dayLabel } = useAcademyDay();
  const pending = useTeacherPendingCounts();
  const sessions = useQuery({
    queryKey: teacherTodayQueryKeys.sessions(day), queryFn: () => fetchTodaySessions(day),
    refetchOnMount: "always",
  });
  const events = todaySessionEntries(sessions.data || [], day);
  const [open, setOpen] = useState(false);
  const summary = sessions.data && todaySummary(sessions.data);
  const gap = summary?.missing;
  return <div className={s.stack}>
    <h2>{dayLabel} 업무</h2>
    {pending.isLoading ? <p role="status">처리할 일 확인 중…</p> : <>
      {(pending.isError || !!pending.failures.length) && <Retry retry={() => void pending.refetch()}>일부 알림을 확인하지 못했습니다.</Retry>}
      {!pending.isError && !pending.failures.length && !pending.items.length && <p>대기 중인 알림이 없습니다.</p>}
      {pending.items.map(row => <Link className={s.choice} key={row.type} to={TEACHER_PENDING_ROUTES[row.type]}>
        <span>{row.label}</span><b>{row.count}건</b></Link>)}
    </>}
    {sessions.isLoading ? <p role="status">오늘 수업 확인 중…</p>
      : sessions.isError || gap == null ? <Retry retry={() => void sessions.refetch()}>수업·출결을 모두 확인하지 못했습니다.</Retry>
      : <>
        <b>오늘 수업 {events.length}건 · {summary?.canOpen
          ? <button type="button" className={s.link} onClick={() => setOpen(true)}>출결 미입력 {gap}명</button>
          : `출결 미입력 ${gap}명`}</b>
        {open && sessions.data && summary?.canOpen && <TodayAttendanceRoster date={day} sessions={sessions.data} mobile
          onRefresh={() => void sessions.refetch()} onClose={() => setOpen(false)} />}
        {events.map(event => <Link className={s.choice} key={event.route} to={event.route}>
          <span>{event.label}</span><b>{event.startTime?.slice(0, 5) || "시간 미정"}</b>
        </Link>)}
      </>}
    <Link className={s.link} to="/workspace/mobile">오늘 화면 보기</Link>
  </div>;
}
