import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "./jeongseongwon";

export function useReviewChatAccess() {
  const { user } = useAuthContext();
  const { program, isLoading, error, refetch } = useProgram();
  const review = isJeongseongwon(program);
  const role = user?.tenantRole;
  return {
    user, isLoading, error, refetch,
    student: review && (role === "student" || role === "parent"),
    staff: review && (role === "owner" || role === "admin" || role === "teacher" || role === "staff"),
  };
}
