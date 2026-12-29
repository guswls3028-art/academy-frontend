import { useQuery } from "@tanstack/react-query";
import { fetchSchoolReport, schoolReportKeys, type SchoolReportPeriod } from "@/shared/api/contracts/schoolReports";
import { Button, EmptyState } from "@/shared/ui/ds";
import SchoolReportPeriodPicker from "./SchoolReportPeriodPicker";
import SchoolReportScoreList from "./SchoolReportScoreList";
import ReportOriginal from "./ReportOriginal";
import { schoolReportPeriodLabel } from "./period";
import styles from "./SchoolReports.module.css";

const moment = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

export default function SchoolReportDetail({ studentId, period, onChange, action }: {
  studentId: number;
  period: SchoolReportPeriod;
  onChange?: (next: SchoolReportPeriod) => void;
  action?: React.ReactNode;
}) {
  const detail = useQuery({
    queryKey: schoolReportKeys.detail(studentId, period),
    queryFn: ({ signal }) => fetchSchoolReport(studentId, period, signal),
    refetchInterval: query => query.state.data?.evidence_files?.some(file => file.photo_ocr_status === "pending") ? 15_000 : false,
  });
  const report = detail.data;
  const label = schoolReportPeriodLabel(period);
  return (
    <div className={styles.detail}>
      {onChange && <SchoolReportPeriodPicker period={period} onChange={onChange} available={report?.available_periods} action={action} />}
      {detail.isPending ? <p role="status">성적표를 불러오는 중…</p> : detail.isError ? (
        <EmptyState scope="panel" tone="error" title="성적표를 불러오지 못했습니다"
          actions={<Button intent="secondary" onClick={() => void detail.refetch()}>다시 시도</Button>} />
      ) : report && (
        <section className={styles.reveal} aria-label={report.student_name + " " + label + " 성적표"}>
          <div className={styles.heading}>
            <h3>{label} 성적표</h3>
            <b>{report.status === "submitted" ? report.scores.length ? `${report.scores.length}과목 제출` : "원본 제출 완료" : report.requested_at ? "요청함" : "미제출"}</b>
            {report.submitted_at && <small>마지막 제출 {moment.format(new Date(report.submitted_at))}</small>}
          </div>
          {report.evidence_files?.filter(file => file.photo_ocr_status || !report.scores.length).map(file =>
            <ReportOriginal key={file.id} file={file} />)}
          {report.scores.length > 0 ? <SchoolReportScoreList report={report} staff /> : !report.has_evidence &&
            <p className={styles.empty}>{report.requested_at ? moment.format(new Date(report.requested_at)) + "에 요청했습니다. 아직 제출한 점수가 없습니다." : "이 시험에 제출한 점수가 없습니다."}</p>}
        </section>
      )}
    </div>
  );
}
