import { useState } from "react";
import { useQueries } from "@tanstack/react-query";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { fetchTodayRoster, type TodayAttendance } from "@/shared/api/contracts/todayAttendance";
import { attendanceQueryKeys } from "@/shared/api/queryKeys/attendance";
import { Button, ICON } from "@/shared/ui/ds";
import { AdminModal, ModalBody, ModalHeader } from "@/shared/ui/modal";
import { formatSessionBlockLabel } from "@/shared/ui/session-block";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";
import styles from "./TodayAttendanceRoster.module.css";

type Props = {
  date: string;
  sessions: TodayAttendance[];
  mobile?: boolean;
  onRefresh: () => void;
  onClose: () => void;
};

function editPath(session: TodayAttendance, mobile: boolean, schedule: number | null, enrollment: number) {
  const path = mobile ? `/workspace/mobile/attendance/${session.id}`
    : `/workspace/lectures/${session.lecture}/sessions/${session.id}/attendance`;
  const params = new URLSearchParams();
  if (schedule !== null) params.set("schedule", String(schedule));
  params.set("enrollment", String(enrollment));
  return `${path}?${params}`;
}

export default function TodayAttendanceRoster({ date, sessions, mobile = false, onRefresh, onClose }: Props) {
  const [expanded, setExpanded] = useState(false);
  // A session can contain several groups today. Fetch their union once and keep names out of the dashboard cache.
  const requested = sessions.filter(s => s.attendance_unset || (expanded && s.attendance_roster_difference));
  const lists = useQueries({ queries: requested.map(session => ({
    queryKey: attendanceQueryKeys.todayRoster(date, session.id),
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchTodayRoster(session, date, signal),
    gcTime: 0, retry: false, refetchOnWindowFocus: false,
  })) });
  const difference = sessions.some(s => s.attendance_roster_difference);

  function rows(kind: "unset" | "roster_difference") {
    const field = kind === "unset" ? "attendance_unset" : "attendance_roster_difference";
    const relevant = lists.filter((q, i) => requested[i][field] || q.data?.[kind].length);
    if (!relevant.length) return <p>미입력 출결이 없습니다.</p>;
    if (relevant.some(q => q.isPending || q.isFetching)) return <p role="status">오늘 출결 명단을 확인하고 있습니다.</p>;
    if (relevant.some(q => q.isError) || lists.some((q, i) => q.data && q.data[kind].length !== requested[i][field])) {
      return <div role="alert">
        <p>명단이 바뀌었거나 출결을 확인하지 못했습니다.</p>
        <Button size="sm" onClick={() => {
          onRefresh();
          relevant.forEach(q => void q.refetch());
        }}>다시 불러오기</Button>
      </div>;
    }
    return lists.map(({ data }, i) => {
      const session = requested[i];
      if (!session[field] || !data?.[kind].length) return null;
      const title = [session.lecture_title, richHtmlToPlainText(formatSessionBlockLabel(session))].filter(Boolean).join(" · ");
      return <section key={session.id}>
        <h3>{title}</h3>
        <ul>{data[kind].map(student => {
          const label = session.schedule_dates?.find(s => s.id === student.schedule_id)?.label;
          const name = <span>{student.student_name}{label && <small>{label}</small>}</span>;
          return <li key={student.enrollment_id}>
            {kind === "unset" ? <Link to={editPath(session, mobile, student.schedule_id, student.enrollment_id)}>
              {name}<strong>출결 입력<ChevronRight size={ICON.sm} aria-hidden /></strong>
            </Link> : name}
          </li>;
        })}</ul>
      </section>;
    });
  }

  return <AdminModal open onClose={onClose} noMinimize trapFocus size="md">
    <ModalHeader title="출결 미입력" description={date} noIcon />
    <ModalBody>
      <div className={styles.roster}>
        {rows("unset")}
        {difference && <details onToggle={event => setExpanded(event.currentTarget.open)}>
          <summary>명단 차이 보기</summary>
          {expanded && <>
            <p>수강 명부에는 있지만 이 수업의 출결표에는 없는 학생입니다. 일부 학생만 참여하는 수업일 수도 있습니다.</p>
            {rows("roster_difference")}
          </>}
        </details>}
      </div>
    </ModalBody>
  </AdminModal>;
}
