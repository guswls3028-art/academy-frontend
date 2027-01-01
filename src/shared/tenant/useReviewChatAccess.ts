import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "./jeongseongwon";
import { hasLearningFeatures } from "./learningFeatures";

export function useReviewChatAccess() {
  const { user } = useAuthContext();
  const { program, isLoading, error, refetch } = useProgram();
  const review = hasLearningFeatures(program);
  const role = user?.tenantRole;
  return {
    user, isLoading, error, refetch,
    studentPolicy: role === "student" && isJeongseongwon(program),
    manageStudentPolicy: role === "owner" && isJeongseongwon(program),
    student: review && (role === "student" || role === "parent"),
    staff: review && (role === "owner" || role === "admin" || role === "teacher" || role === "staff"),
  };
}
