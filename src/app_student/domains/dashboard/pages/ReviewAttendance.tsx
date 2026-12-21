import { Link } from "react-router";
import { Badge } from "@/shared/ui/ds";
import { ATTENDANCE_META, getAttendanceLabel, type AttendanceStatus } from "@/shared/ui/badges/attendanceStatus";
import type { MyExamGradeSummary } from "@student/domains/grades/api/grades.api";
import { useAttendanceSummary } from "@student/domains/attendance/useAttendanceSummary";
import styles from "./StudentToday.module.css";

export default function ReviewAttendance({ exams, today }: { exams: MyExamGradeSummary[]; today: string }) {
  const attendance = useAttendanceSummary();
  const rows = attendance.data?.recent.slice(0, 4) ?? [];
  return (
    <section className={styles.reviewAttendance} aria-label="출석 · 성적">
      <header><h2>출석 · 성적</h2><Link to="/student/attendance">출결 전체 보기</Link></header>
      {attendance.isPending ? <p role="status">출결을 불러오는 중이에요.</p>
        : attendance.isError ? <div role="alert">출결을 불러오지 못했어요. <button type="button" onClick={() => void attendance.refetch()}>다시 시도</button></div>
        : rows.length === 0 ? <p>아직 출결 기록이 없어요.</p>
        : <ul>{rows.map(row => {
          const results = exams.filter(exam => exam.session_id === row.session_id && exam.total_score != null);
          return (
            <li key={row.session_id}>
              <Badge shape="square" tone={ATTENDANCE_META[row.status as AttendanceStatus]?.tone ?? "neutral"}>
                {getAttendanceLabel(row.status)}
              </Badge>
              <div>
                {row.can_view_session ? <Link to={`/student/sessions/${row.session_id}`}>{row.session_title}</Link> : row.session_title}
                <small>{[row.lecture_title, row.date].filter(Boolean).join(" · ")}</small>
              </div>
              {results.length > 0 ? (
                <div className={styles.attendanceScores}>
                  {results.map(exam => (
                    <Link key={`${exam.exam_id}-${exam.enrollment_id}`} to={`/student/exams/${exam.exam_id}/result`}>
                      {exam.title} <strong>{exam.total_score}점</strong> <span aria-hidden="true">›</span>
                    </Link>
                  ))}
                </div>
              ) : row.date === today && <Badge tone="info" shape="square">오늘</Badge>}
            </li>
          );
        })}</ul>}
    </section>
  );
}
