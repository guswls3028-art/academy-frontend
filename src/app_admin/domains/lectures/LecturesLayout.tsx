// PATH: src/app_admin/domains/lectures/layout/LecturesLayout.tsx
import { useProgram } from "@/shared/program";
import { hasLearningFeatures } from "@/shared/tenant/learningFeatures";
import { Outlet } from "react-router";
import { DomainLayout } from "@/shared/ui/layout";

const LECTURES_TABS = [
  { key: "list", label: "강의목록", path: "/workspace/lectures", exact: true },
  { key: "past", label: "지난강의", path: "/workspace/lectures/past" },
];

export default function LecturesLayout() {
  const { program } = useProgram();
  // The academy list owns its counted tabs and places search in the page heading.
  if (hasLearningFeatures(program)) return <Outlet />;
  return (
    <DomainLayout
      title="강의 관리"
      description="강의 목록 · 지난 강의 · 수강생 · 출결 · 리포트"
      tabs={LECTURES_TABS}
    >
      <Outlet />
    </DomainLayout>
  );
}
