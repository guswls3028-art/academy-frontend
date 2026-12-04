import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { isJeongseongwonLayoutPreview } from "./jeongseongwonLayoutPreview";

export function useReviewChatAccess() {
  const { user } = useAuthContext();
  const { program, isLoading, error, refetch } = useProgram();
  const review = isJeongseongwonLayoutPreview(window.location.hostname, program?.tenantCode);
  const role = user?.tenantRole;
  return {
    user, isLoading, error, refetch,
    student: review && role === "student",
    staff: review && (role === "owner" || role === "admin" || role === "teacher" || role === "staff"),
  };
}
