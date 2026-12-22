// PATH: src/app_admin/domains/students/StudentsLayout.tsx
import { Outlet, useLocation } from "react-router";
import { useQueries } from "@tanstack/react-query";
import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import { fetchStudents } from "./api/students.api";
import { adminStudentsQueryKeys } from "./queryKeys";
import styles from "./pages/AcademyRoster.module.css";
import { DomainLayout } from "@/shared/ui/layout";

const STUDENTS_TABS = [
  { key: "home", label: "홈", path: "/workspace/students/home" },
  { key: "surveys", label: "설문·성적 취합", path: "/workspace/students/surveys" },
  { key: "requests", label: "가입신청", path: "/workspace/students/requests" },
  { key: "deleted", label: "삭제된 학생", path: "/workspace/students/deleted" },
];

export default function StudentsLayout() {
  const { program } = useProgram();
  const { pathname } = useLocation();
  const academy = isJeongseongwon(program);
  const roster = academy && /\/students\/(home|deleted)\/?$/.test(pathname);
  // Only request the unfiltered totals in this roster. Do not keep contact details in the counts.
  const counts = useQueries({
    queries: roster ? [false, true].map(deleted => ({
      queryKey: [...adminStudentsQueryKeys.students, program?.tenantCode, "roster-count", deleted],
      queryFn: async ({ signal }: { signal: AbortSignal }) =>
        (await fetchStudents("", { page_size: 1 }, "name", 1, deleted, signal)).count,
      staleTime: 30_000,
    })) : [],
  });
  const badge = (index: number) => {
    const state = counts[index];
    if (!state || state.isError) return undefined;
    return state.isPending ? "…" : state.data?.toLocaleString("ko-KR");
  };
  const tabs = academy ? [
    { ...STUDENTS_TABS[0], label: "재원생", badge: badge(0) },
    { ...STUDENTS_TABS[3], label: "퇴원생", badge: badge(1) },
    STUDENTS_TABS[2], STUDENTS_TABS[1],
  ] : STUDENTS_TABS;
  return (
    <DomainLayout
      title="학생 관리"
      description="학생 추가 · 학교 성적 · 상담"
      tabs={tabs}
      className={roster ? styles.workspace : undefined}
      headerActions={counts.some(count => count.isError) ? (
        <button className={styles.retry} type="button" onClick={() => {
          counts.forEach(count => { if (count.isError) void count.refetch(); });
        }}>인원 수 다시 불러오기</button>
      ) : undefined}
    >
      <Outlet />
    </DomainLayout>
  );
}
