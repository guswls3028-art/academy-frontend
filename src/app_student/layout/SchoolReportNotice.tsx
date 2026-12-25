import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router";
import { ClipboardList, ChevronRight } from "lucide-react";
import { ICON } from "@/shared/ui/ds";
import { fetchOutstandingReports, schoolReportKeys, type SchoolReportPeriod } from "@/shared/api/contracts/schoolReports";
import { periodKey, schoolReportPeriodLabel, studentSchoolReportLink, studentSchoolReportPath } from "@/shared/product/schoolReports/period";
import styles from "./SchoolReportNotice.module.css";

export default function SchoolReportNotice({ userId }: { userId: number }) {
  const { pathname, search } = useLocation();
  const inNotifications = pathname === "/student/notifications";
  const query = useQuery({
    queryKey: schoolReportKeys.outstanding(userId),
    queryFn: ({ signal }) => fetchOutstandingReports(signal),
    enabled: !inNotifications,
    staleTime: 30_000,
    refetchInterval: 90_000,
    refetchOnWindowFocus: true,
    retry: 1,
  });
  // Keep drafts intact and let the notification list handle its own request links.
  if (inNotifications) return null;
  const pending = query.data ?? [];
  const current = pending.find(item => "?" + periodKey(item) === search);
  const [first, ...others] = current ? [current, ...pending.filter(item => item !== current)] : pending;
  const editing = pathname === studentSchoolReportPath || pathname === "/student/submit/score";
  if (!first && !query.isError) return null;

  const item = (period: SchoolReportPeriod & { require_evidence?: boolean }) => (
    <Link key={periodKey(period)} className={styles.request} to={studentSchoolReportLink(period)}>
      <ClipboardList size={ICON.md} aria-hidden />
      <span><small>선생님 요청 · {period.academic_year}학년도</small>
        <strong>{schoolReportPeriodLabel(period)} {period.require_evidence ? "성적표 원본을 제출해 주세요" : "성적을 제출해 주세요"}</strong>
      </span>
      <b>제출하기 <ChevronRight size={ICON.sm} aria-hidden /></b>
    </Link>
  );
  return (
    <aside className={styles.notice} aria-label="미제출 성적 안내" aria-live="polite">
      {first && (editing ? (
        <div className={styles.request}>
          <ClipboardList size={ICON.md} aria-hidden />
          <span><small>선생님 요청 · 미제출 {others.length + 1}건</small>
            <strong>{first.academic_year}학년도 {schoolReportPeriodLabel(first)}{first.require_evidence && " · 원본 필수"}</strong>
          </span>
        </div>
      ) : item(first))}
      {!editing && others.length > 0 && <details key={periodKey(first)}><summary>다른 제출 요청 {others.length}건</summary>{others.map(item)}</details>}
      {query.isError && <button type="button" onClick={() => void query.refetch()}>제출 요청을 확인할 수 없어요. 다시 확인</button>}
    </aside>
  );
}
