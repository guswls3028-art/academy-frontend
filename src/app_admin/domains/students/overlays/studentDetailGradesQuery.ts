import type { QueryClient } from "@tanstack/react-query";
import {
  fetchAdminStudentGrades,
  type StudentExamGrade,
  type StudentGradesResponse,
} from "@/shared/api/contracts/studentGrades";
import { adminStudentsQueryKeys } from "../queryKeys";

// Keep staff notes out of ordinary grade report caches while retaining prefix invalidation.
export function studentDetailGradesQuery(studentId: number) {
  return {
    queryKey: adminStudentsQueryKeys.studentGradeCorrections(studentId),
    queryFn: () => fetchAdminStudentGrades(studentId, { includeExamCorrections: true }),
  };
}

// Each PATCH needs a GET started after its own commit. Two cards may save
// concurrently, so don't cancel another card's verification or replace its row.
export async function readStudentExamCorrection(qc: QueryClient, studentId: number, exam: StudentExamGrade) {
  const { queryKey, queryFn } = studentDetailGradesQuery(studentId);
  const matches = (row: StudentExamGrade) => row.exam_id === exam.exam_id
    && row.session_id === exam.session_id && row.enrollment_id === exam.enrollment_id;
  const before = qc.getQueryData<StudentGradesResponse>(queryKey)?.exams.find(matches);
  await qc.cancelQueries({ queryKey, exact: true });
  const fresh = await queryFn();
  const rows = fresh.exams.filter(matches);
  if (rows.length !== 1 || rows[0].correction === undefined) {
    await qc.invalidateQueries({ queryKey, exact: true });
    return null;
  }
  const correction = rows[0].correction;
  qc.setQueryData<StudentGradesResponse>(queryKey, (current) => {
    if (!current || !before || !current.exams.includes(before)) return undefined;
    return { ...current, exams: current.exams.map((row) => row === before ? { ...row, correction } : row) };
  });
  return correction;
}
