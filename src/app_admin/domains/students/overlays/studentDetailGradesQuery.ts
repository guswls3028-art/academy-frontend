import { fetchAdminStudentGrades } from "@/shared/api/contracts/studentGrades";
import { adminStudentsQueryKeys } from "../queryKeys";

// Keep staff notes out of ordinary grade report caches while retaining prefix invalidation.
export function studentDetailGradesQuery(studentId: number) {
  return {
    queryKey: [...adminStudentsQueryKeys.studentGrades(studentId), "exam-corrections"] as const,
    queryFn: () => fetchAdminStudentGrades(studentId, { includeExamCorrections: true }),
  };
}
