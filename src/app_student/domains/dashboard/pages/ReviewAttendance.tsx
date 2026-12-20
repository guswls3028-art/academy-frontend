import { Link } from "react-router";
import { getAttendanceLabel } from "@/shared/ui/badges/attendanceStatus";
import type { MyExamGradeSummary } from "@student/domains/grades/api/grades.api";
import { useAttendanceSummary } from "@student/domains/attendance/useAttendanceSummary";
import styles from "./StudentToday.module.css";

export default function ReviewAttendance({ exams }: { exams: MyExamGradeSummary[] }) {
  const attendance = useAttendanceSummary();
  const rows = attendance.data?.recent.slice(0, 4) ?? [];
  return (
    <section className={styles.reviewAttendance} aria-label="출석 · 성적">
      <header><h2>출석 · 성적</h2><Link to="/student/attendance">출결 전체 보기</Link></header>
      {attendance.isPending ? <p role="status">출결을 불러오는 중이에요.</p>
        : attendance.isError ? <div role="alert">출결을 불러오지 못했어요. <button type="button" onClick={() => void attendance.refetch()}>다시 시도</button></div>
        : rows.length === 0 ? <p>아직 출결 기록이 없어요.</p>
        : <ul>{rows.map(row => (
          <li key={row.session_id}>
            <span>{getAttendanceLabel(row.status)}</span>
            <div>{row.can_view_session ? <Link to={`/student/sessions/${row.session_id}`}>{row.session_title}</Link> : row.session_title}
              <small>{[row.lecture_title, row.date].filter(Boolean).join(" · ")}</small>
            </div>
            <div>{exams.filter(exam => exam.session_id === row.session_id && exam.total_score != null).map(exam =>
              <Link key={`${exam.exam_id}-${exam.enrollment_id}`} to={`/student/exams/${exam.exam_id}/result`}>{exam.title} {exam.total_score}점</Link>)}</div>
          </li>
        ))}</ul>}
    </section>
  );
}
