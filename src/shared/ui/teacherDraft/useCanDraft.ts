import { useAuthContext } from "@/auth/context/AuthContext";
import { useProgram } from "@/shared/program";
import { isJeongseongwon } from "@/shared/tenant/jeongseongwon";

export function useCanDraft() {
  const { program } = useProgram();
  const { user } = useAuthContext();
  const sandbox = program?.tenantCode.startsWith("qa-ymath-realuse-fe-") && program.feature_flags?.teacher_drafts_qa === true;
  return (isJeongseongwon(program) || sandbox) && ["owner", "admin", "staff", "teacher"].includes(user?.tenantRole ?? "");
}
