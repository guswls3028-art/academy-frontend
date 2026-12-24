import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { ChevronDown } from "lucide-react";
import { fetchSchoolReportSummary, schoolReportKeys } from "@/shared/api/contracts/schoolReports";
import { Button, ICON } from "@/shared/ui/ds";
import { FeatureHelp } from "@/shared/ui/guide/FeatureHelp";
import { collectionPath, periodKey, schoolReportPeriodLabel } from "./period";
import SchoolReportPeriodPicker from "./SchoolReportPeriodPicker";
import { useReportPeriod } from "./useReportPeriod";
import styles from "./SchoolReportSummary.module.css";

export default function SchoolReportSummary({ mobile = false }: { mobile?: boolean }) {
  const navigate = useNavigate();
  const [period, changePeriod] = useReportPeriod();
  const path = mobile ? "/workspace/mobile/results?tab=school-report&" : collectionPath + "?";
  const { data, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: schoolReportKeys.summary(period),
    queryFn: ({ signal }) => fetchSchoolReportSummary(period, signal),
    retry: false,
    refetchOnMount: "always",
    refetchOnWindowFocus: "always",
    refetchInterval: 120_000,
  });

  return (
    <section className={styles.panel} aria-labelledby="school-report-summary">
      <div className={styles.heading}>
        <div className={styles.caption}>
          <h2 id="school-report-summary">성적 취합</h2>
          <FeatureHelp tone={mobile ? "teacher" : "admin"} topic="school-report"
            title="성적 취합 안내" ariaLabel="성적 취합 도움말" />
        </div>
        <Button size="sm" intent="primary" onClick={() => navigate(path + periodKey(period))}>성적 취합 요청</Button>
      </div>
      <details className={styles.picker}>
        <summary>
          <span>{period.academic_year}학년도 {schoolReportPeriodLabel(period)}</span>
          <span>시험 변경 <ChevronDown size={ICON.sm} aria-hidden /></span>
        </summary>
        <SchoolReportPeriodPicker period={period} onChange={changePeriod} />
      </details>
      {isPending ? <p role="status">성적 취합 현황을 불러오는 중…</p>
        : isError ? <div className={styles.error} role="alert">
          성적 취합 현황을 불러오지 못했습니다.
          <Button size="sm" loading={isFetching} onClick={() => void refetch()}>다시 조회</Button>
        </div>
        : !data.total ? <p>취합 대상 학생이 없습니다.</p>
        : <div className={styles.result} key={periodKey(period)}>
          <div className={styles.numbers}>
            <span>누적 제출률 <strong>{Math.round(data.submitted / data.total * 1000) / 10}%</strong></span>
            <span>전체 <b>{data.total}명</b></span>
          </div>
          <progress aria-label="성적표 제출" max={data.total} value={data.submitted} />
          <div className={styles.counts}>
            <span>제출 <strong>{data.submitted}명</strong></span>
            <span>미제출 <strong>{data.missing}명</strong></span>
          </div>
          {data.missing > 0 && <div className={styles.targets} aria-label="미제출 학생 구분">
            {data.first > 0 && <span>첫 요청 {data.first}명</span>}
            {data.reminders > 0 && <span>재알림 {data.reminders}명</span>}
            {data.unavailable > 0 && <span>앱 요청 불가 {data.unavailable}명</span>}
          </div>}
        </div>}
    </section>
  );
}
