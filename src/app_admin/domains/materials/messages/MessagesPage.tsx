// PATH: src/app_admin/domains/materials/messages/MessagesPage.tsx
import { useNavigate } from "react-router";
import { EmptyState, Button } from "@/shared/ui/ds";

export default function MessagesPage() {
  const navigate = useNavigate();

  return (
    <EmptyState
      mode="embedded"
      title="알림톡 문구와 발송 이력은 메시지 메뉴에서 관리합니다"
      description="발송할 문구를 편집하거나 이전 발송 결과를 확인하세요."
      actions={
        <div className="flex flex-wrap justify-center gap-2">
          <Button intent="primary" size="md" onClick={() => navigate("/workspace/message/templates")}>
            문구 관리
          </Button>
          <Button intent="secondary" size="md" onClick={() => navigate("/workspace/message/log")}>
            발송 이력 보기
          </Button>
        </div>
      }
    />
  );
}
