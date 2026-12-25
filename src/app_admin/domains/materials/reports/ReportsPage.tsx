// PATH: src/app_admin/domains/materials/reports/ReportsPage.tsx
import { useNavigate } from "react-router";
import { EmptyState, Button } from "@/shared/ui/ds";

export default function ReportsPage() {
  const navigate = useNavigate();

  return (
    <EmptyState
      mode="embedded"
      title="성적표는 차시의 성적 탭에서 확인하세요"
      description="강의와 차시를 선택한 뒤 성적 탭에서 학생별 점수를 확인하고 성적표를 출력하거나 알림톡으로 보낼 수 있습니다."
      actions={
        <Button intent="primary" size="md" onClick={() => navigate("/workspace/lectures")}>
          강의에서 성적표 열기
        </Button>
      }
    />
  );
}
