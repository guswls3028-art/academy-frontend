import { useParams, useSearchParams, Link } from "react-router";
import { useQuery } from "@tanstack/react-query";
import useAuth from "@/auth/hooks/useAuth";
import api from "@/shared/api/axios";
import { getParentStudentId } from "@/shared/api/parentStudentSelection";
import { Button } from "@/shared/ui/ds";
import { extractApiError } from "@/shared/utils/extractApiError";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { weeklyGuideQueryKeys } from "@/shared/weeklyGuide/queryKeys";
import styles from "@/shared/weeklyGuide/WeeklyGuide.module.css";

type Published = { session_id: number; student_id: number; student_name: string; lecture_title: string; session_title: string; published_at: string; body: string };

export default function ParentWeeklyReportPage() {
  const { sessionId } = useParams();
  const [params] = useSearchParams();
  const { user } = useAuth();
  const parent = user?.tenantRole === "parent";
  const child = parent ? getParentStudentId() : null;
  const intended = params.get("student");
  const matches = !!child && (intended === null || String(child) === intended);
  const valid = /^[1-9]\d*$/.test(sessionId ?? "");
  const query = useQuery({
    queryKey: weeklyGuideQueryKeys.published(getTenantCodeForApiRequest(), user?.id, child, sessionId),
    queryFn: async () => (await api.get<Published>(`/results/me/weekly-guides/${sessionId}/`, { headers: { "X-Student-Id": String(child) } })).data,
    enabled: parent && matches && valid,
    retry: false,
  });
  return <main className={`${styles.guide} student-weekly-report`}><h1>주간 학습 리포트</h1>
    {!parent ? <p>이 안내는 학부모 계정에서 열 수 있습니다.</p>
      : !valid ? <p>알림톡에 있는 리포트 링크를 다시 열어 주세요.</p>
      : !matches ? <p>상단 자녀 선택에서 이 알림을 받은 자녀를 선택해 주세요.</p>
      : query.isPending ? <p role="status">학습 기록을 불러오고 있습니다.</p>
      : query.isError ? <div role="alert"><p>{extractApiError(query.error, "공개된 리포트를 불러오지 못했습니다.")}</p><Button onClick={() => void query.refetch()}>다시 조회</Button></div>
      : query.data.student_id === child && <article className={styles.section}><h2>{query.data.student_name} · {query.data.lecture_title}</h2>
        <p>{query.data.session_title} · <time dateTime={query.data.published_at}>{new Date(query.data.published_at).toLocaleDateString("ko-KR")} 공개</time></p>
        <pre className={styles.message}>{query.data.body}</pre></article>}
    <Link to="/student/grades">성적 보드 열기</Link>
  </main>;
}
