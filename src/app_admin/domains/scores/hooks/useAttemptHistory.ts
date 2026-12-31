import { useQuery } from "@tanstack/react-query";
import useAuth from "@/auth/hooks/useAuth";
import { readActiveAuthGenerationSafely } from "@/shared/auth/tokenSession";
import { getTenantCodeForApiRequest } from "@/shared/tenant";
import { fetchAttemptHistory, type AttemptScope } from "../api/attemptHistory";
import { scoresQueryKeys } from "../api/queryKeys";

export function useAttemptHistory(sourceType: "exam" | "homework", sourceId: number, enrollmentId: number) {
  const { user, authUnavailable } = useAuth();
  const tenant = getTenantCodeForApiRequest();
  const generation = readActiveAuthGenerationSafely();
  const isExam = sourceType === "exam";
  const scope: AttemptScope | null = isExam && !authUnavailable && tenant && generation
    && user?.tenantRole && ["owner", "admin", "teacher", "staff"].includes(user.tenantRole)
    ? { tenant, generation, userId: user.id, role: user.tenantRole }
    : null;
  const key = scoresQueryKeys.attemptHistory(sourceType, sourceId, enrollmentId);
  // Preserve the invalidation prefix used by grade edits. An old account's revision
  // must never be used to confirm an attempt under another login or role.
  const queryKey = isExam ? [...key, scope] : key;
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => fetchAttemptHistory(
      isExam
        ? { enrollment_id: enrollmentId, exam_id: sourceId }
        : { enrollment_id: enrollmentId, homework_id: sourceId },
      scope, signal,
    ),
    enabled: (!isExam || !!scope) && Number.isFinite(sourceId) && Number.isFinite(enrollmentId),
  });
  return { query, scope, queryKey };
}
