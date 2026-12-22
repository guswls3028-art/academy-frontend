import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { hasLearningFeatures } from "@/shared/tenant/learningFeatures";

export function useCanDraft() {
  const { program } = useProgram();
  const { user } = useAuthContext();
  const sandbox = program?.is_active && program.learning_features_enabled === undefined && program.tenantCode.startsWith("qa-ymath-realuse-fe-") && program.feature_flags?.teacher_drafts_qa === true;
  return (hasLearningFeatures(program) || sandbox) && ["owner", "admin", "staff", "teacher"].includes(user?.tenantRole ?? "");
}
