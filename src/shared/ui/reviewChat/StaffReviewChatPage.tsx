import { Navigate, useLocation } from "react-router";
import { useReviewChatAccess } from "@/shared/tenant/useReviewChatAccess";
import StudentMessageSettings from "./StudentMessageSettings";
import ReviewChat from "@/shared/ui/reviewChat/ReviewChat";

export default function StaffReviewChatPage() {
  const access = useReviewChatAccess();
  const { pathname } = useLocation();
  if (access.isLoading) return <p role="status">학원 정보를 확인하고 있습니다.</p>;
  if (access.error) return <p role="alert">학원 정보를 불러오지 못했습니다. <button onClick={() => void access.refetch()}>다시 시도</button></p>;
  if (!access.staff || !access.user) {
    return <Navigate to={pathname.startsWith("/workspace/mobile/") ? "/workspace/mobile" : "/workspace/message/templates"} replace />;
  }
  return <ReviewChat key={access.user.id} userId={access.user.id} staff
    settingsAction={access.manageStudentPolicy ? <StudentMessageSettings userId={access.user.id} /> : undefined} />;
}
