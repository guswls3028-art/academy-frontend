import { Link } from "react-router";
import { Badge } from "@/shared/ui/ds";
import { ATTENDANCE_META, getAttendanceLabel, type AttendanceStatus } from "@/shared/ui/badges/attendanceStatus";
import type { MyExamGradeSummary } from "@student/domains/grades/api/grades.api";
import { useMyGradeRows } from "@student/domains/grades/hooks/useMyGradesSummary";
import { useAttendanceSummary, type AttendanceSummary } from "../useAttendanceSummary";
import styles from "./ReviewAttendance.module.css";

type Rows = AttendanceSummary["recent"];

function AttendanceRows({ rows, exams, today }: { rows: Rows; exams: MyExamGradeSummary[]; today?: string }) {
  const scores = new Map<number, MyExamGradeSummary[]>();
  for (const exam of exams) {
    if (exam.session_id == null || exam.total_score == null || !Number.isFinite(exam.total_score)
      || exam.student_results_published === false || exam.is_provisional || exam.submission_pending
      || exam.grading_status === "subjective_pending" || exam.achievement === "NOT_SUBMITTED"
      || exam.meta_status === "NOT_SUBMITTED") continue;
    const results = scores.get(exam.session_id) ?? [];
    results.push(exam);
    scores.set(exam.session_id, results);
  }

  return <ul>{rows.map(row => {
    const results = scores.get(row.session_id);
    const title = row.session_title || "차시";
    const qrTime = !today && row.qr_checked_in_at && new Date(row.qr_checked_in_at)
      .toLocaleTimeString("ko-KR", { timeZone: "Asia/Seoul", hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
    const session = <>
      <Badge shape="square" tone={ATTENDANCE_META[row.status as AttendanceStatus]?.tone ?? "neutral"}>
        {getAttendanceLabel(row.status)}
      </Badge>
      <span>
        <span>{title}</span>
        <small>{[row.lecture_title, row.date, qrTime && `QR ${qrTime}`, !today && !row.can_view_session && "출결 이력"].filter(Boolean).join(" · ")}</small>
      </span>
    </>;
    return (
      <li key={row.session_id}>
        {row.can_view_session === true
          ? <Link className={styles.session} to={`/student/sessions/${row.session_id}`}>{session}</Link>
          : <div className={styles.session}>{session}</div>}
        {results ? (
          <div className={styles.attendanceScores}>
            {results.map(exam => (
              <Link key={`${exam.exam_id}-${exam.enrollment_id}`} to={`/student/exams/${exam.exam_id}/result`}>
                <span>{exam.title}</span> <strong>{exam.total_score}점</strong> <span aria-hidden="true">›</span>
              </Link>
            ))}
          </div>
        ) : today && row.date === today && <Badge tone="info" shape="square">오늘</Badge>}
      </li>
    );
  })}</ul>;
}

export function ReviewAttendance({ exams, today }: { exams: MyExamGradeSummary[]; today: string }) {
  const attendance = useAttendanceSummary();
  const rows = attendance.data?.recent.slice(0, 4) ?? [];
  return (
    <section className={styles.reviewAttendance} aria-label="출석 · 성적">
      <header><h2>출석 · 성적</h2><Link to="/student/attendance">출결 전체 보기</Link></header>
      {attendance.isPending ? <p role="status">출결을 불러오는 중이에요.</p>
        : attendance.isError ? <div role="alert">출결을 불러오지 못했어요. <button type="button" onClick={() => void attendance.refetch()}>다시 시도</button></div>
        : rows.length === 0 ? <p>아직 출결 기록이 없어요.</p>
        : <AttendanceRows rows={rows} exams={exams} today={today} />}
    </section>
  );
}

export function ReviewAttendanceHistory({ rows }: { rows: Rows }) {
  const grades = useMyGradeRows({ reuseFreshData: true });
  return (
    <section className={styles.reviewAttendance} aria-label="차시별 출결 · 성적">
      <header><h2>차시별 출결 · 성적</h2><span>최근 {rows.length}건</span></header>
      {grades.isPending && <p role="status">성적을 확인하고 있어요.</p>}
      {grades.isError && (
        <div role="alert">
          성적을 불러오지 못했어요.{" "}
          <button type="button" disabled={grades.isFetching} onClick={() => void grades.refetch()}>
            {grades.isFetching ? "확인 중…" : "다시 시도"}
          </button>
        </div>
      )}
      {rows.length ? <AttendanceRows rows={rows} exams={grades.isSuccess ? grades.data.exams : []} />
        : <p>최근 출결 기록이 없어요.</p>}
    </section>
  );
}
