import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router";
import { ChevronRight } from "lucide-react";
import { ICON } from "@/shared/ui/ds";
import { fetchMyProfile } from "@student/domains/profile/public/profile.api";
import { studentQueryKeys } from "@student/shared/api/queryKeys";
import { fetchOutstandingReports, schoolReportKeys } from "@/shared/api/contracts/schoolReports";
import { schoolReportPeriodLabel, studentSchoolReportLink } from "@/shared/product/schoolReports/period";
import { surveysApi, type Survey } from "@/shared/api/surveys";
import { surveyQueryKeys } from "@/shared/api/surveyQueryKeys";
import { richHtmlToPlainText } from "@/shared/utils/richHtml";
import styles from "./StudentAssistant.module.css";

type Task = { title: string; detail: string; to: string };
export type StudyTasks = {
  userId: number;
  homework: Task[];
  exams: Task[];
  loading: boolean;
  paused: boolean;
  failures: string[];
  refresh: () => void;
};

async function openSurveys(studentId: number, signal: AbortSignal) {
  const open: Survey[] = [];
  const seen = new Set<number>();
  let offset = 0;
  while (true) {
    signal.throwIfAborted();
    const { count, results } = await surveysApi.myList(studentId, offset);
    if (!Number.isSafeInteger(count) || count < 0 || !Array.isArray(results)
      || (!results.length && offset < count)) throw new Error("설문 목록을 확인하지 못했어요.");
    for (const item of results) {
      if (seen.has(item.id)) throw new Error("설문 목록이 변경됐어요.");
      seen.add(item.id);
      if (item.can_respond && !item.answered) open.push(item);
    }
    offset += results.length;
    if (offset >= count) return open;
  }
}

export function PendingWork({ study }: { study: StudyTasks }) {
  const profile = useQuery({ queryKey: studentQueryKeys.me, queryFn: fetchMyProfile, staleTime: 30_000, retry: 1 });
  const studentId = profile.data?.id;
  const reports = useQuery({
    queryKey: schoolReportKeys.outstanding(study.userId),
    queryFn: ({ signal }) => fetchOutstandingReports(signal),
    refetchOnMount: "always", retry: 1,
  });
  const surveys = useQuery({
    queryKey: [...surveyQueryKeys.studentRoot(studentId), "unanswered"],
    enabled: !!studentId && !profile.isError,
    queryFn: ({ signal }) => openSurveys(studentId!, signal),
    refetchOnMount: "always", retry: 1,
  });

  const queries = [profile, reports, surveys];
  const paused = study.paused || queries.some(query => query.isPaused);
  if (paused || study.loading || queries.some(query => query.isFetching)) {
    return <p role="status">{paused ? "연결되면 제출할 일을 확인할게요." : "제출할 일을 확인하고 있어요…"}</p>;
  }

  const failures = [...study.failures];
  const tasks = [...study.homework, ...study.exams];
  if (!reports.isSuccess) failures.push("학교 성적표");
  else for (const period of reports.data) {
    tasks.push({ title: period.academic_year + "학년도 " + schoolReportPeriodLabel(period), detail: "학교 성적표", to: studentSchoolReportLink(period) });
  }
  if (!studentId || profile.isError || !surveys.isSuccess) failures.push("설문");
  else for (const survey of surveys.data) {
    tasks.push({ title: richHtmlToPlainText(survey.title), detail: "설문과 성적 취합", to: "/student/surveys/" + survey.id });
  }
  function retry() {
    if (study.failures.length) study.refresh();
    if (reports.isError) void reports.refetch();
    if (!studentId || profile.isError) void profile.refetch();
    else if (surveys.isError) void surveys.refetch();
  }
  return <>
    {tasks.length > 0 ? <p>지금 확인한 항목이 {tasks.length}건 있어요.</p>
      : !failures.length && <p>지금 제출하거나 응시할 항목이 없어요.</p>}
    {failures.length > 0 && <div role="alert">
      <p>{failures.join(" · ")} 항목을 확인하지 못했어요.</p>
      <button type="button" className={styles.retry} onClick={retry}>다시 확인</button>
    </div>}
    {tasks.map(({ title, detail, to }, i) => (
      <Link key={to + i} to={to} className={styles.task}>
        <span><small>{detail}</small>{title}</span><ChevronRight size={ICON.sm} aria-hidden />
      </Link>
    ))}
  </>;
}
