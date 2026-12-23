// PATH: src/app_admin/domains/students/StudentsLayout.tsx
import { Link, Outlet, useLocation } from "react-router";
import { ChevronRight } from "lucide-react";
import { useQueries } from "@tanstack/react-query";
import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";
import { fetchStudents } from "./api/students.api";
import { adminStudentsQueryKeys } from "./queryKeys";
import styles from "./pages/AcademyRoster.module.css";
import { DomainLayout } from "@/shared/ui/layout";
import { ICON } from "@/shared/ui/ds";

const STUDENTS_TABS = [
  { key: "home", label: "홈", path: "/workspace/students/home" },
  { key: "surveys", label: "설문·성적 취합", path: "/workspace/students/surveys" },
  { key: "requests", label: "가입신청", path: "/workspace/students/requests" },
  { key: "deleted", label: "보관함", path: "/workspace/students/deleted" },
];

export default function StudentsLayout() {
  const { program } = useProgram();
  const { pathname } = useLocation();
  const academy = isJeongseongwon(program);
  const studentHome = !academy && /\/students\/home\/?$/.test(pathname);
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
      help={studentHome ? (
        <>
          <p>학생을 검색하거나 ‘학생 추가’에서 한 명씩 또는 엑셀로 등록할 수 있습니다.</p>
          <div className="mt-3 border-t border-[var(--color-border-divider)] pt-1">
            <Link
              to="/workspace/settings/organization#initial-password"
              className="flex min-h-11 items-center justify-between gap-2 rounded text-sm font-semibold text-[var(--color-primary)] hover:underline focus-visible:outline-2"
            >
              학생 · 학부모 초기 비밀번호 설정
              <ChevronRight size={ICON.sm} aria-hidden />
            </Link>
            <p>학원 정보에서 신규 계정의 기본값을 정합니다. 기존 계정의 비밀번호는 바뀌지 않습니다.</p>
          </div>
        </>
      ) : undefined}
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
